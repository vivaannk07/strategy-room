"""Dry-race backtest: how close does the model's replay of each real strategy land?

    cd backend
    ./.venv/Scripts/python.exe -m scripts.backtest > backtest_final.txt

Same protocol as backtest_v6*.txt. Every classified finisher with a recorded race time
(lapped cars included, as in v6), simulated on their own real stop laps, every stint on medium, 500
runs, through POST /api/simulate's own code (the router's loader and `_run`).
D = simulated median - real finish time (negative = model faster than reality).
Coverage = share of drivers whose real time falls inside the simulated P10-P90.
A race that answers 409 is wet/mixed and excluded. One process, races in order.
"""

from __future__ import annotations

import sys
from pathlib import Path
from statistics import fmean, median

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import HTTPException  # noqa: E402

from app.db import close_pool, run  # noqa: E402
from app.routers import simulate as simulate_router  # noqa: E402
from app.schemas import SimulationRequest, StrategyStop  # noqa: E402

RUNS = 500


def backtest_race(baseline) -> tuple[list[tuple[str, float, bool]], str | None]:
    """[(driver, D, real time inside P10-P90)], or the reason the race was refused."""
    rows = []
    for driver in sorted(baseline.laps_completed):
        millis = baseline.finish_time_ms.get(driver)
        if millis is None:
            continue
        request = SimulationRequest(
            season=baseline.season,
            round=baseline.round,
            driver_id=driver,
            num_simulations=RUNS,
            strategy=[StrategyStop(lap=lap, compound_in="medium") for lap in sorted(baseline.stop_laps(driver))],
        )
        try:
            sim = simulate_router._run(request, baseline).simulated
        except HTTPException as exc:
            if exc.status_code == 409:
                return [], "409 wet/mixed"
            print(f"SKIPPED {baseline.season} R{baseline.round} {driver}: {exc.status_code} {exc.detail}")
            continue
        real = millis / 1000.0
        rows.append((driver, sim.median_time_seconds - real, sim.p10_time_seconds <= real <= sim.p90_time_seconds))
    return rows, None


def line(label: str, rows: list[tuple[str, float, bool]], note: str = "") -> str:
    deltas = [d for _, d, _ in rows]
    coverage = sum(inside for *_, inside in rows) / len(rows)
    return (
        f"{label:<36} {len(rows):>4} {fmean(abs(d) for d in deltas):>9.1f} {fmean(deltas):>9.1f} "
        f"{coverage:>10.0%} {median(abs(d) for d in deltas):>9.1f}  {note}"
    ).rstrip()


def main() -> int:
    try:
        races = run(lambda conn: conn.execute(
            "SELECT season, round, race_name FROM races ORDER BY season DESC, round DESC"
        ).fetchall())
        baselines = [(name, simulate_router._load_baseline_with_fit(s, r)) for s, r, name in races]
    finally:
        close_pool()

    print(f"{'race':<36} {'n':>4} {'mean|D| s':>9} {'mean D s':>9} {'in P10-P90':>10} {'med|D| s':>9}")
    all_rows, refused, by_race = [], [], {}
    for name, baseline in baselines:
        label = f"{baseline.season} R{baseline.round:<2} {name}"
        rows, why = backtest_race(baseline)
        if why:
            refused.append(f"{label}: {why}")
            continue
        notes = []
        if baseline.red_flag_laps:
            notes.append(f"red flag L{','.join(map(str, baseline.red_flag_laps))}")
        if (baseline.season, baseline.round) == (2026, 19):
            notes.append("hand-corrected SC laps 59-63")
        print(line(label, rows, "; ".join(notes)))
        by_race[(baseline.season, baseline.round)] = (rows, bool(baseline.red_flag_laps))
        all_rows += rows

    print()
    print(line("ALL DRY RACES", all_rows, f"{len(by_race)} races"))
    no_flags = [row for rows, flagged in by_race.values() if not flagged for row in rows]
    print(line("dry, excl. red-flag races", no_flags, f"{sum(not f for _, f in by_race.values())} races"))
    no_hand = [row for key, (rows, _) in by_race.items() if key != (2026, 19) for row in rows]
    print(line("dry, excl. hand-corrected Mexico 2026", no_hand, f"{len(by_race) - 1} races"))
    for reason in refused:
        print(f"REFUSED {reason}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
