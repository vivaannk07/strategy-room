"""Check that simulated positions agree with the paired verdict, for every cached race and driver.

    cd backend
    ./.venv/Scripts/python.exe -m scripts.check_positions
    ./.venv/Scripts/python.exe -m scripts.check_positions --before b408751 --workers 8

Goes through POST /api/simulate's own code: the router's loader (fits a stale pace model,
as the API would) and its `_run`. For every driver it simulates the real stops on medium,
plus variants of them: each stop on hard, each on soft, each dropped, all moved 5 laps
earlier and later, one extra stop, no stops. 500 runs each, seeded from the request.

  a. Real stops on medium: the real position in 100% of runs, the last lap of
     `lap_by_lap` on the real finish position, and the chart equal to the real line on
     every lap.
  b. A run whose difference vs its control run is >= 0 never finishes ahead of the real
     position. Also on the chart: a lap where the chart's run is behind its control run
     never shows a position better than the real one on that lap.
  c. faster_share 0 -> no run finishes ahead of the real position.
  d. Before/after: simulations whose modal finish beats the real position while the
     verdict says slower (faster_share plus half the ties < 0.4). "Before" is `--before`'s simulation.py,
     run on the same baseline and seed.

The real position is the official classification for a driver with a finish time or a
disqualification, otherwise (a retirement) the recorded position on their last lap,
which is what the Pit Wall shows them against. Exit 0 if no check has a violation.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import types
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from itertools import accumulate
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from fastapi import HTTPException  # noqa: E402

from app import simulation  # noqa: E402
from app.db import close_pool, connect  # noqa: E402
from app.routers import simulate as simulate_router  # noqa: E402
from app.schemas import PairedSummary, SimulationRequest, SimulationResponse, StrategyStop  # noqa: E402

RUNS = 500
SHIFT = 5
SLOWER_SHARE = 0.4  # below this the Pit Wall's verdict is LEANS or CLEARLY SLOWER
# The last commit that read finish positions from the raw simulated time.
DEFAULT_BEFORE = "b408751"

# Spies on the real code: what each simulate call fed its finish positions and chart.
_seen: dict[str, tuple] = {}


def _spy(name: str) -> None:
    original = getattr(simulation, name)

    def wrapper(*args):
        result = original(*args)
        _seen[name] = (args, result)
        return result

    setattr(simulation, name, wrapper)


_spy("_finish_positions")
_spy("_lap_by_lap")

_before_module: types.ModuleType | None = None


class _BeforeResponse(SimulationResponse):
    finish_status: str | None = None


class _BeforePaired(PairedSummary):
    # Older code doesn't send it; only its finish distribution and chart are compared.
    slower_share: float = 0.0


def _before(ref: str) -> types.ModuleType:
    """`ref`'s simulation.py as a module, loaded once per worker."""
    global _before_module
    if _before_module is None:
        source = subprocess.run(
            ["git", "show", f"{ref}:backend/app/simulation.py"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        ).stdout
        module = types.ModuleType("simulation_before")
        sys.modules[module.__name__] = module  # dataclasses look their module up
        exec(compile(source, f"{ref}:backend/app/simulation.py", "exec"), module.__dict__)
        # The response schema has gained required fields since `ref`; only its finish
        # distribution and chart are compared, so let the old code build one without them.
        module.SimulationResponse = _BeforeResponse
        module.PairedSummary = _BeforePaired
        _before_module = module
    return _before_module


def _final_lap(baseline, driver: str) -> int:
    """The same last lap `run_simulation` simulates to."""
    completed = baseline.laps_completed.get(driver, 0)
    final = min(baseline.total_laps, completed) if completed else baseline.total_laps
    return min(final, max(baseline.lap_times[driver]))


def _strategies(stops: list[int], final_lap: int) -> list[tuple[str, dict[int, str]]]:
    real = {lap: "medium" for lap in stops}
    out = [("real stops, medium", real)]
    if final_lap < 3:
        return out
    for lap in stops:
        out.append((f"stop L{lap} on hard", {**real, lap: "hard"}))
        out.append((f"stop L{lap} on soft", {**real, lap: "soft"}))
        out.append((f"drop stop L{lap}", {k: v for k, v in real.items() if k != lap}))
    for shift in (-SHIFT, SHIFT):
        moved = {min(max(lap + shift, 1), final_lap - 1): "medium" for lap in stops}
        if stops and len(moved) == len(stops) and moved != real:
            out.append((f"all stops {shift:+d} laps", moved))
    edges = [0, *stops, final_lap]
    start, end = max(zip(edges, edges[1:]), key=lambda stint: stint[1] - stint[0])
    if end - start >= 2:
        out.append((f"extra stop L{(start + end) // 2}", {**real, (start + end) // 2: "medium"}))
    if stops:
        out.append(("no stops", {}))
    return out


def _real_position(baseline, driver: str, final_lap: int) -> int:
    """Worked out from the data, not from the code under test."""
    if (
        baseline.finish_time_ms.get(driver) is not None
        or baseline.statuses.get(driver) == "Disqualified"
    ):
        return baseline.finish_positions[driver]
    return baseline.lap_positions.get(driver, {}).get(final_lap, 0)


def _reasons(baseline, driver: str, final_lap: int) -> str:
    """What is special about this driver's result, from the data."""
    status = baseline.statuses.get(driver, "")
    finish = baseline.finish_positions.get(driver)
    out = []
    if status == "Disqualified":
        out.append("disqualified")
    elif baseline.finish_time_ms.get(driver) is None:
        out.append(f"retired ({status}), no finish time: anchored on their last lap")
    elif status not in ("Finished", "Lapped"):
        out.append(f"classified retirement ({status})")
    if status == "Lapped":
        out.append("lapped")
    road = baseline.lap_positions.get(driver, {}).get(final_lap)
    timed = baseline.finish_time_ms.get(driver) is not None or status == "Disqualified"
    if timed and road and road != finish:
        out.append(f"P{road} on the road at L{final_lap}, classified P{finish}")
    return "; ".join(out) or "finished"


def _modal(distribution: dict[int, int]) -> int:
    """Most common finish; a tie goes to the better position, as the Pit Wall shows it."""
    return min(distribution, key=lambda position: (-distribution[position], position))


def _slower(paired) -> bool:
    """The Pit Wall's verdict share (raceData.js `winShare`): wins plus half the ties.

    Skips its near-tie override, which only turns slower verdicts into TOSS-UP, so this
    flags a superset.
    """
    ties = 1 - paired.faster_share - paired.slower_share
    return round(paired.faster_share + ties / 2, 4) < SLOWER_SHARE  # 4 dp, as winShare


def check_race(task: tuple) -> dict:
    baseline, before_ref = task
    race = f"{baseline.season} R{baseline.round}"
    result = {"race": race, "drivers": 0, "skipped": [], "refused": None, "sims": []}
    for driver in sorted(baseline.laps_completed):
        if not baseline.lap_times.get(driver):
            result["skipped"].append((race, driver, "no lap data (did not start)"))
            continue
        final_lap = _final_lap(baseline, driver)
        stops = sorted(lap for lap in baseline.stop_laps(driver) if lap <= final_lap)
        real = _real_position(baseline, driver, final_lap)
        reasons = _reasons(baseline, driver, final_lap)
        result["drivers"] += 1
        for label, strategy in _strategies(stops, final_lap):
            request = SimulationRequest(
                season=baseline.season,
                round=baseline.round,
                driver_id=driver,
                num_simulations=RUNS,
                strategy=[StrategyStop(lap=lap, compound_in=c) for lap, c in sorted(strategy.items())],
            )
            _seen.clear()
            try:
                after = simulate_router._run(request, baseline)
            except HTTPException as exc:
                if exc.status_code == 409:
                    result["refused"] = "409: wet or mixed conditions"
                    return result
                result["skipped"].append((race, driver, f"{label}: {exc.status_code} {exc.detail}"))
                continue
            (_, _, _, paired, _), finishes = _seen["_finish_positions"]
            (_, _, run, control, first_changed, _), rows = _seen["_lap_by_lap"]
            gained = [a - b for a, b in zip(accumulate(run.lap_times), accumulate(control.lap_times))]
            before = _before(before_ref).run_simulation(request, baseline)
            result["sims"].append(
                {
                    "race": race,
                    "driver": driver,
                    "label": label,
                    "reasons": reasons,
                    "real": real,
                    "is_real": label == "real stops, medium",
                    "distribution": dict(after.simulated.finish_position_distribution),
                    "before": dict(before.simulated.finish_position_distribution),
                    "before_chart_end": before.lap_by_lap[-1].hypothetical_position,
                    "paired": after.simulated.paired,
                    "chart": [
                        (r.lap, r.hypothetical_position, r.actual_position) for r in after.lap_by_lap
                    ],
                    # b: runs at or behind their control that still finish ahead
                    "chart_gained": round(gained[-1], 3),
                    "b_runs": [
                        (round(diff, 3), pos) for diff, pos in zip(paired, finishes)
                        if diff >= 0 and pos < real
                    ],
                    "b_chart": [
                        (r.lap, round(gained[r.lap - 1], 3), r.hypothetical_position, r.actual_position)
                        for r in rows
                        if r.lap >= first_changed
                        and gained[r.lap - 1] >= 0
                        and r.hypothetical_position < r.actual_position
                    ],
                }
            )
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--before", default=DEFAULT_BEFORE, help="git ref of the code to compare against")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()

    try:
        with connect() as conn, conn.cursor() as cur:
            cur.execute("SELECT season, round FROM races ORDER BY season, round")
            races = cur.fetchall()
        baselines = [simulate_router._load_baseline_with_fit(s, r) for s, r in races]
    finally:
        close_pool()

    with ProcessPoolExecutor(args.workers) as pool:
        results = list(pool.map(check_race, [(b, args.before) for b in baselines if b]))

    sims = [sim for res in results for sim in res["sims"]]
    real_sims = [s for s in sims if s["is_real"]]
    exceptions: dict[str, list[str]] = {k: [] for k in ("a1", "a2", "a3", "b", "b_chart", "c")}

    def where(s: dict) -> str:
        return f"{s['race']} {s['driver']} [{s['label']}] real P{s['real']} ({s['reasons']})"

    for s in real_sims:
        n = sum(s["distribution"].values())
        if s["distribution"] != {s["real"]: n}:
            exceptions["a1"].append(f"{where(s)}: distribution {s['distribution']}")
        last = s["chart"][-1]
        if last[1] != s["real"]:
            exceptions["a2"].append(f"{where(s)}: last lap L{last[0]} P{last[1]}")
        off = [(lap, h, a) for lap, h, a in s["chart"] if h != a]
        if off:
            exceptions["a3"].append(f"{where(s)}: {len(off)} laps differ, first L{off[0][0]} P{off[0][1]} vs P{off[0][2]}")
    for s in sims:
        if s["b_runs"]:
            worst = min(s["b_runs"], key=lambda run: run[1])
            exceptions["b"].append(f"{where(s)}: {len(s['b_runs'])} runs, e.g. diff +{worst[0]}s -> P{worst[1]}")
        if s["b_chart"]:
            lap, g, h, a = s["b_chart"][0]
            exceptions["b_chart"].append(f"{where(s)}: {len(s['b_chart'])} laps, e.g. L{lap} gained +{g}s -> P{h} vs P{a}")
        if s["paired"].faster_share == 0 and min(s["distribution"]) < s["real"]:
            exceptions["c"].append(f"{where(s)}: distribution {s['distribution']}")

    def bug(s: dict, distribution: dict[int, int]) -> bool:
        return _slower(s["paired"]) and _modal(distribution) < s["real"]

    bug_before = [s for s in sims if bug(s, s["before"])]
    bug_after = [s for s in sims if bug(s, s["distribution"])]
    chart_before = [s for s in sims if _slower(s["paired"]) and s["before_chart_end"] < s["real"]]
    chart_after = [s for s in sims if _slower(s["paired"]) and s["chart"][-1][1] < s["real"]]
    slower = [s for s in sims if _slower(s["paired"])]
    drivers = lambda group: len({(s["race"], s["driver"]) for s in group})  # noqa: E731

    refused = [(r["race"], r["refused"]) for r in results if r["refused"]]
    skipped = [row for r in results for row in r["skipped"]]
    print(f"Races cached: {len(races)}, simulated: {len(results) - len(refused)}, refused: {len(refused)}")
    print(f"Drivers simulated: {sum(r['drivers'] for r in results if not r['refused'])}, "
          f"not simulatable: {len(skipped)}. Simulations: {len(sims)} x {RUNS} runs "
          f"(plus as many controls, and again on {args.before} for d)\n")
    rows = [
        ("a1 real stops: real position in 100% of runs", len(real_sims), "drivers", "a1"),
        ("a2 real stops: last chart lap = real finish", len(real_sims), "drivers", "a2"),
        ("a3 real stops: chart = real line on every lap", len(real_sims), "drivers", "a3"),
        ("b  run diff >= 0 never ahead of real (sims with any)", len(sims), "sims", "b"),
        ("b  chart lap behind control never ahead of real", len(sims), "sims", "b_chart"),
        ("c  faster_share 0 -> no run ahead of real", sum(s["paired"].faster_share == 0 for s in sims), "sims", "c"),
    ]
    print(f"{'check':<54} {'checked':>8}  violations")
    for name, checked, unit, key in rows:
        print(f"{name:<54} {checked:>6} {unit[0]}  {len(exceptions[key])}")
    print(f"\nd  verdict slower ({len(slower)} sims, {drivers(slower)} drivers), modal finish ahead of real:")
    print(f"   before ({args.before}): {len(bug_before)} sims, {drivers(bug_before)} drivers")
    print(f"   after  (working tree): {len(bug_after)} sims, {drivers(bug_after)} drivers")
    print("   same, last chart lap ahead of real:")
    print(f"   before: {len(chart_before)} sims, {drivers(chart_before)} drivers; after: {len(chart_after)} sims, {drivers(chart_after)} drivers")

    for race, why in refused:
        print(f"\nREFUSED {race}: {why}")
    for race, driver, why in skipped:
        print(f"SKIPPED {race} {driver}: {why}")
    for key, items in exceptions.items():
        for item in items:
            print(f"EXCEPTION {key}: {item}")
    for s in bug_after:
        print(
            f"EXCEPTION d: {where(s)}: modal P{_modal(s['distribution'])}, "
            f"faster_share {s['paired'].faster_share}, slower_share {s['paired'].slower_share}, distribution {s['distribution']}"
        )
    for s in chart_after:
        print(
            f"EXCEPTION d-chart: {where(s)}: last lap P{s['chart'][-1][1]}, the chart's run "
            f"{s['chart_gained']:+}s on its control, faster_share {s['paired'].faster_share}, "
            f"slower_share {s['paired'].slower_share}"
        )
    return 0 if not any(exceptions.values()) and not bug_after and not chart_after else 1


if __name__ == "__main__":
    raise SystemExit(main())
