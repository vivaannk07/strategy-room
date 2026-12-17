# API Contract

Base URL (dev): `http://localhost:8000/api`

Races are identified by **`season` + `round`**, matching how Jolpica identifies them
(`/ergast/f1/{season}/{round}/...`). There is no composite string id.

## Upstream field mapping

Our API returns snake_case and typed values. Jolpica returns camelCase/PascalCase and
**every scalar is a string**, including numbers. Cast on ingest.

| Our field | Jolpica source (path within `MRData.RaceTable.Races[0]`) | Note |
|---|---|---|
| `season` | `season` | string → int |
| `round` | `round` | string → int |
| `race_name` | `raceName` | |
| `circuit_id` | `Circuit.circuitId` | e.g. `monza` |
| `circuit_name` | `Circuit.circuitName` | e.g. `Autodromo Nazionale di Monza` |
| `date` | `date` | `YYYY-MM-DD` |
| `driver_id` | `Results[].Driver.driverId` | e.g. `leclerc` |
| `driver_name` | `Driver.givenName` + `Driver.familyName` | Jolpica has no single full-name field |
| `driver_code` | `Driver.code` | e.g. `LEC` |
| `constructor_id` | `Results[].Constructor.constructorId` | e.g. `ferrari` |
| `constructor_name` | `Results[].Constructor.name` | e.g. `Ferrari` |
| `grid` | `Results[].grid` | |
| `laps_completed` | `Results[].laps` | |
| `status` | `Results[].status` | e.g. `Finished`, `Lapped`, `Retired` |
| `finish_position` | `Results[].position` | Always numeric, even for retirements |
| `position_text` | `Results[].positionText` | `"1"`, `"R"`, `"D"`… — the real classification |
| `finish_time_ms` | `Results[].Time.millis` | **Absent entirely for non-classified drivers** |
| `pit_lap` | `PitStops[].lap` | |
| `pit_stop_number` | `PitStops[].stop` | 1-indexed per driver |
| `pit_duration_seconds` | `PitStops[].duration` | e.g. `"24.335"` → numeric. Total pit-lane loss, not stationary time |
| `lap_number` | `Laps[].number` | |
| `lap_time` | `Laps[].Timings[].time` | `"1:27.623"` — **mm:ss.SSS string, not seconds** |
| `lap_position` | `Laps[].Timings[].position` | |

Notes on the upstream shape:

- Everything is wrapped in `MRData.RaceTable.Races[]`. `Races` is an array even for a
  single race — an empty array means the season/round doesn't exist (Jolpica returns
  HTTP 200, not 404).
- `Results[].Time.time` is the *winner's* total time (`"1:14:40.727"`) but a **gap**
  (`"+22.820"`) for everyone else. Only `Time.millis` is a consistent total race time.
- `Time` is missing on retirements. Guard for it — don't assume the key exists.
- **Tire compound is not available from Jolpica at all.** No endpoint exposes it. See
  the compound note under `POST /api/simulate`.
- `/laps` is paginated by **individual driver timing**, not by lap. The 2024 Italian GP
  returns `total: 1008` with a default `limit: 30`. Page with `?limit=N&offset=M` until
  `offset + limit >= total`, or laps will silently truncate after lap 2.
- `PitStops` sits at the same level as `Results` (a sibling under `Races[0]`), so pit
  stops and results come from two separate requests and are joined on `driverId`.

---

## GET /api/races
List past races available to select from (cached from Jolpica, most recent seasons first).

**Query params**
| Param | Type | Required | Description |
|---|---|---|---|
| season | integer | no | Filter by season year, e.g. `2024` |
| limit | integer | no | Max results, default 50 |

**Response 200**
```json
[
  {
    "season": 2024,
    "round": 16,
    "race_name": "Italian Grand Prix",
    "circuit_id": "monza",
    "circuit_name": "Autodromo Nazionale di Monza",
    "date": "2024-09-01",
    "conditions": "dry",
    "simulatable": true
  }
]
```

- `conditions` — `"dry"` or `"mixed"` from the race's fitted pace model, `null` if it has
  never been fitted (it is fitted on ingest, so every cached race has one today).
- `simulatable` — `false` only when `conditions` is `"mixed"`: such a race answers
  `POST /api/simulate` with a 409 (below). An unfitted race (`null`) is `true`, since
  the first simulate fits it (and could then still find it mixed).
- Race list, race detail and the simulation's race data are cached in the API process for
  up to 15 minutes. An ingest or refit made by the API process clears it; one made by a
  script (another process) shows after the 15 minutes or an API restart.

---

## GET /api/races/{season}/{round}
Full detail for one race — drivers who took part, actual pit stops, and actual results.
Used to populate the Strategy Builder and as the baseline for comparison.

**Path params**
| Param | Type | Description |
|---|---|---|
| season | integer | Season year, e.g. `2024` |
| round | integer | Round within the season, e.g. `16` |

**Response 200**
```json
{
  "season": 2024,
  "round": 16,
  "race_name": "Italian Grand Prix",
  "circuit_id": "monza",
  "circuit_name": "Autodromo Nazionale di Monza",
  "date": "2024-09-01",
  "conditions": "dry",
  "simulatable": true,
  "total_laps": 53,
  "drivers": [
    {
      "driver_id": "leclerc",
      "driver_code": "LEC",
      "driver_name": "Charles Leclerc",
      "constructor_id": "ferrari",
      "constructor_name": "Ferrari",
      "grid": 4,
      "actual_pit_stops": [
        { "stop": 1, "lap": 15, "duration_seconds": 24.109 }
      ],
      "actual_finish_position": 1,
      "actual_position_text": "1",
      "actual_status": "Finished",
      "finish_status": "classified",
      "actual_laps_completed": 53,
      "actual_finish_time_seconds": 4480.727
    }
  ],
  "neutralized_laps": [],
  "red_flag_laps": [],
  "free_change_laps": []
}
```

- `neutralized_laps` — the laps the race pace model detected as run behind a safety car or
  VSC (plus restart laps), so the UI can show race control before any simulation. `[]`
  when the race has no pace model yet (it is fitted on the first simulate) or had no
  neutralisation. Australia 2024 returns `[17, 18, 57, 58]`.
- `red_flag_laps` — laps that held a red-flag stoppage: field median over 3× the race's
  green reference pace (simulation-logic.md Step 5b). Worked out from the cached laps on
  every request; `[]` with no pace model or no red flag. Italy 2026 returns `[4]`, Mexico
  City 2026 `[46]`.
- `free_change_laps` — the lap before each red flag, which is where Jolpica books the
  field's red-flag tyre change (Italy 2026 `[3]`, Mexico City 2026 `[45]`). A simulated
  stop on a free-change lap or a red-flag lap costs nothing.
- `conditions` and `simulatable` — as in the race list.
- `finish_status` — how the driver's race ended, one of `"classified"` (a numeric
  `actual_position_text`, which includes a car that retired late but was still
  classified), `"retired"` (`R`, `N`), `"disqualified"` (status `Disqualified`, or `D`/`E`)
  or `"did_not_start"` (status `Did not start`/`Withdrew`, or `W`/`F`). A lap-1 retirement
  with 0 laps is `"retired"`, not `"did_not_start"`.
- `total_laps` is derived — Jolpica has no such field. Use the winner's `Results[].laps`
  (equivalently `max(Results[].laps)`).
- `actual_finish_time_seconds` is `Time.millis / 1000`, and is `null` for any driver with
  no `Time` object (retirements).
- `actual_pit_stops` carries no compound — Jolpica doesn't publish it. The lap/duration
  values in the example above illustrate the shape only; real values come from
  `/pitstops.json` (verified there, e.g. `hulkenberg` lap 5, `"duration": "38.875"`;
  `gasly` lap 10, `"duration": "24.335"`).

**Response 404** — season/round not found upstream (Jolpica returns an empty `Races` array;
we translate that to a 404). With `ALLOW_LIVE_INGEST` off (the default) an uncached race
is never fetched: it is a 404 with `"detail": "Race not available."`. This applies to the
laps route and `POST /api/simulate` too.

---

## GET /api/races/{season}/{round}/drivers/{driver_id}/laps
One driver's recorded laps for a race, in lap order. The actual-strategy view plots these;
race detail doesn't carry them because it would be every driver's laps at once (~1000 rows).

**Path params**
| Param | Type | Description |
|---|---|---|
| season | integer | Season year, e.g. `2024` |
| round | integer | Round within the season, e.g. `16` |
| driver_id | string | e.g. `leclerc` |

**Response 200**
```json
[
  { "lap": 1, "position": 3, "lap_time_seconds": 91.482 },
  { "lap": 2, "position": 3, "lap_time_seconds": 87.107 }
]
```

- Straight from the `laps` cache. `lap_time_seconds` is the whole lap as timed, so pit
  in/out laps, lap 1 and safety-car laps are all in there unfiltered.
- `position` and `lap_time_seconds` are nullable.
- A driver who took part but has no timing data (older seasons) returns `[]`, not 404.
- Fetches and caches the race from Jolpica first if it isn't cached and `ALLOW_LIVE_INGEST`
  is on, same as race detail.

**Response 404** — season/round not found upstream, or the driver didn't take part.

---

## POST /api/simulate
Runs the Monte Carlo simulation for a hypothetical strategy against a race's baseline.

**Request body**
```json
{
  "season": 2024,
  "round": 16,
  "driver_id": "leclerc",
  "strategy": [
    { "lap": 15, "compound_in": "medium" },
    { "lap": 35, "compound_in": "hard" }
  ],
  "num_simulations": 500
}
```

`num_simulations` is optional (default 500; the Pit Wall sends 500) and must be between 1
and 1000 inclusive; anything outside that range is rejected with FastAPI's standard 422
validation error. `strategy` holds at most 10 stops (more is a 400, below). A request body
over 32 KB is refused with **413** `{"detail": "Request body too large."}` before it is
parsed, by `Content-Length` or as a chunked body streams in.

**Compound note.** `compound_in` is **user input only** — it's what the user picks on the
timeline UI, not something we can read back from Jolpica. Because the real stint compounds
are unknown, the baseline is the driver's actual *lap times*, not a reconstructed
compound-by-compound model. The simulation applies degradation to the hypothetical
strategy and compares against recorded actual lap times.

What that degradation is has changed. The **magnitude** of tire falloff is measured from
the driver's own recorded lap times for that race (`simulation-logic.md` Step 0), so a
Ferrari and a Sauber no longer degrade identically. The compound the user picks supplies
only the **ratio** — soft ×1.6, medium ×1.0, hard ×0.6 against that measured magnitude —
plus an absolute fresh-tire pace offset. We derive how fast a car's lap time fell away;
we still never assert which compound produced it. The response's `pace_model` block says
where the number came from.

**Response 200**
```json
{
  "season": 2024,
  "round": 16,
  "driver_id": "leclerc",
  "finish_status": "classified",
  "baseline_time_seconds": 4480.727,
  "simulated": {
    "mean_time_seconds": 4476.5,
    "median_time_seconds": 4476.2,
    "p10_time_seconds": 4468.9,
    "p90_time_seconds": 4483.1,
    "neutralized_laps": [],
    "stops_under_neutralization": 0,
    "delta_vs_actual_seconds": -4.5,
    "delta_vs_control_seconds": -3.1,
    "control": {
      "median_time_seconds": 4479.3,
      "p10_time_seconds": 4471.0,
      "p90_time_seconds": 4487.6
    },
    "paired": {
      "median_seconds": -3.0,
      "p10_seconds": -9.4,
      "p90_seconds": 2.8,
      "faster_share": 0.71,
      "slower_share": 0.29
    },
    "finish_position_distribution": {
      "1": 412,
      "2": 78,
      "3": 10
    }
  },
  "lap_by_lap": [
    { "lap": 1, "hypothetical_position": 2, "actual_position": 2,
      "hypothetical_lap_time_seconds": 87.412, "actual_lap_time_seconds": 87.412 },
    { "lap": 2, "hypothetical_position": 2, "actual_position": 2,
      "hypothetical_lap_time_seconds": 84.903, "actual_lap_time_seconds": 84.903 }
  ],
  "pace_model": {
    "tier": 1,
    "tier_source": "driver",
    "source_driver_id": "leclerc",
    "degradation_per_lap": 0.05933,
    "degradation_floored": false,
    "degradation_stderr": 0.0067,
    "fuel_effect_per_lap": 0.05946,
    "beyond_evidence": false,
    "hypothetical_max_tire_age": 37,
    "max_observed_stint_laps": 41
  }
}
```

- `p10_time_seconds` / `p90_time_seconds` — 10th and 90th percentile of total race time
  across the runs (same run times as `mean`/`median`). The band 80% of runs finish inside.
- `neutralized_laps` — the laps of this race really run behind a safety car or VSC (plus
  restart laps), as detected by the pace model, that the simulation replayed. On these
  laps the hypothetical driver runs the recorded neutralised pace instead of modeled tire
  pace, in every run. Empty for a race with no detected neutralisation (Monza 2024).
- `stops_under_neutralization` — how many of the submitted stops fall on one of those laps.
  Each such stop is priced at what stopping under neutralisation really cost the cars that
  did it in this race (in-lap + out-lap against the non-pitting field), falling back to
  15–18s off the pit-lane loss only if nobody did. Stops on green laps pay the full loss.
  There are no random safety cars — see simulation-logic.md Step 5. A stop on a red-flag
  or free-change lap is free and isn't priced this way (Step 5b); it still counts here,
  since red-flag laps are neutralised too. Through a red flag, `lap_by_lap` follows the
  real times of the position the driver held going in, up to the end of the neutralised
  block around it (Step 5b), so the red-flag lap's time includes the stoppage.
- `finish_status` — the driver's, as in race detail. `baseline_time_seconds` and
  `delta_vs_actual_seconds` are `null` unless the driver has a recorded finish time.
- `delta_vs_actual_seconds` — `median_time_seconds` minus the recorded finish time (the
  median, the same statistic as the headline time). Includes the model's own bias for this
  driver and race (see simulation-logic.md Step 6).
- `control` — the driver's **actual** stop laps, all on medium, run through the same model
  with the same `num_simulations` and the same random draws. Median and P10/P90 of total
  race time.
- `delta_vs_control_seconds` — `median_time_seconds − control.median_time_seconds`. Two
  model runs share the model's bias, so it cancels here; this is the number that measures
  what the strategy change did. Submitting the real stop laps on medium returns exactly 0.
  "The real stop laps" are the control's: race detail's `actual_pit_stops` laps with a
  lapped car's untimed red-flag change (booked two laps before the flag) moved to the lap
  before the flag, as the Pit Wall seeds them. Sending the raw booked lap as an extra stop
  (Mexico City 2026, Lawson: 11, 42, 44, 45) is a different strategy and is not 0.
- `paired` — run *i* of the strategy minus run *i* of the control, over all
  `num_simulations` runs. The pairing is exact: run *i* of both sides uses the same random
  draws (tyre-wear slope, pace offset, per-lap scatter, and the stop cost on every lap), so
  the difference is the strategy's effect under the same luck. `median_seconds` and `p10_seconds` / `p90_seconds` of that per-run
  difference, `faster_share`: the fraction of runs (0..1) where the strategy's total
  time was **strictly** lower than the control's, and `slower_share`: the fraction (0..1)
  where it was **strictly** higher. Ties are the rest, `1 − faster_share − slower_share`.
  Submitting the real stop laps on medium gives identical runs: every difference is 0 and
  both shares are `0`, not 0.5 — a tie is neither a win nor a loss. `paired.median_seconds` is close to `delta_vs_control_seconds` but not
  equal (median of differences vs. difference of medians).
- **Deterministic.** The seed is derived from the request — `season`, `round`,
  `driver_id`, the strategy (sorted by lap) and `num_simulations` — via SHA-256, so the
  same request always returns byte-identical JSON, across server restarts too. Reordering
  the stops in the list doesn't change the result; changing anything else re-rolls it.
- `finish_position_distribution` — how many of the `num_simulations` runs ended in each
  position. Anchored to the official classification (simulation-logic.md Step 4b): run
  *i*'s position is the real one, moved past the same-lap rivals that the driver's real
  time plus (run *i* − control run *i*) beats or loses to. So it agrees with `paired`:
  the real stops on medium give the real position in every run, and a run at or behind
  its control never finishes ahead of it. A disqualified driver gets their classified
  position in every run. A retirement (no finish time) is anchored the same way on the
  last lap they ran: their recorded **running** position there, moved past the rivals'
  recorded cumulative times on that lap. So for a retirement the distribution is where
  they were running when their race ended, not their classified result (Verstappen,
  Australia 2024: P2 on lap 3, classified R/19); read it with `finish_status`.
- `lap_by_lap` — track position and lap time per lap for both strategies, used to draw the
  Compare view chart. One run, not all 500: the one with the median paired difference
  (ties by total time, so the real stops on medium show the median-time run), so the
  chart's end agrees with the verdict. `actual_position` comes from
  `Laps[].Timings[].position`, except on a classified driver's last lap, where it is the
  official finish position (so a penalty shows on the chart). From the first changed lap
  on, `hypothetical_position` is anchored the same way: the real position on that lap,
  moved by what the run had gained or lost on its matching control run by then. The real
  stops on medium return `hypothetical_position == actual_position` on every lap.
  `hypothetical_lap_time_seconds` is that run's lap
  time with any pit-stop cost on that lap included; it equals `actual_lap_time_seconds`
  before the first changed lap and on replayed neutralised laps that were clean for the
  driver. `actual_lap_time_seconds` is the recorded `lap_time_seconds`. Both nullable;
  `actual_lap_time_seconds` is `null` where upstream recorded no time.

### The `pace_model` block

Always present. It exists so the frontend can caveat honestly: a tier-1 and a tier-4
answer are the same shape and deserve very different confidence.

| Field | Meaning |
|---|---|
| `tier` | `1` this driver's own laps, `2` their team-mate's, `3` the field median for this race, `4` the generic compound table |
| `tier_source` | `driver` \| `team-mate` \| `field` \| `generic` — the same thing, in words |
| `source_driver_id` | Whose laps the number came from. The driver at tier 1, their team-mate at tier 2, `null` at tiers 3 and 4 |
| `degradation_per_lap` | The measured falloff, medium-equivalent. The compound multiplier is applied on top of this, so it's the number to show, not the effective one |
| `degradation_floored` | `true` when the fitted slope came in under the physical floor and the floor is what `degradation_per_lap` reports. The number is then a lower bound on this car's tire wear, not a measurement of it |
| `degradation_stderr` | Standard error the Monte Carlo resamples with, already widened for extrapolation. A large value next to a small `degradation_per_lap` means "we don't really know" |
| `fuel_effect_per_lap` | Seconds gained per lap as fuel burns off, pooled across the field for this race |
| `beyond_evidence` | `true` when the strategy asks for a longer stint than **anyone** ran in this race. The result is an extrapolation; the chart should say so |
| `hypothetical_max_tire_age` | Longest stint the submitted strategy runs, in laps |
| `max_observed_stint_laps` | Longest stint anyone actually ran in this race — what `beyond_evidence` is measured against |

Suggested UI treatment: tier 1 needs no caveat; tier 2 should name the team-mate ("modeled
from Ricciardo's tire wear — Tsunoda retired on lap 7"); tier 3 and 4 should be visibly
approximate; `beyond_evidence` should mark the chart region past
`max_observed_stint_laps`. `degradation_floored` deserves its own line rather than being
folded into the tier, because it can be `true` at tier 1: the fit is the driver's own, it
just came back flatter than any tire behaves ("at least 0.029 s/lap — Norris's own laps
fit flatter than that, which we don't believe").

**Response 400** — the strategy can't be simulated, with a message in `detail`:

- more than 10 stops;
- an unknown `compound_in`;
- a pit lap outside the race (`1..total_laps`);
- two stops on the same lap;
- a stop on the race's final lap (`total_laps`), which can't change the result;
- a stop after the driver's last lap (a retirement, or the last lap with timing data). A
  stop on that last lap itself is allowed;
- the driver has no lap data cached (no timing, e.g. a lap-1 retirement with 0 laps), or
  no usable green-flag laps to model their pace from.

No real stop in the cache (1047 across 30 races) and no free-change or red-flag lap for a
driver still running at the flag is rejected by these rules.

**Response 413** — request body over 32 KB.

**Response 404** — race or driver not found.

**Response 409** — the *race* can't be simulated. Currently this means only one thing: the
race ran in wet or changing conditions, which the tire model does not support.

```json
{
  "detail": {
    "code": "unsupported_conditions",
    "message": "Season 2023 round 13 ran in wet or changing conditions, which the tire model does not support.",
    "season": 2023,
    "round": 13,
    "conditions": "mixed"
  }
}
```

Detected two ways, because they catch different races: a race that *changes* conditions
shows a sustained block of laps off its own median, while a race that was wet from lights
to flag looks perfectly normal against itself and is only visible against the same
circuit's pace in other cached races. The second check needs at least one other race at
that circuit already fitted as dry; on a circuit we have only seen once, a lights-to-flag
wet race is still undetectable and will be simulated. See degradation-model.md, Step B.

A wet or drying race makes lap times move for reasons that have nothing to do with tire
age, so any degradation fitted from it is garbage. We could fall back to the generic
compound table and still return a number — and that is the wrong answer, because the
number would look exactly as confident as a real one. The frontend should show "this race
can't be simulated — wet/mixed conditions" and offer a different race.

**409, not 400**, deliberately: nothing about the submitted strategy is wrong, so the UI
must not blame the user's pit laps. Branch on `detail.code`; `conditions` is included so
the message can be specific. FastAPI's own validation errors are 422 with a *list* under
`detail`, so the two never collide.

The race is still ingested and `GET /api/races/{season}/{round}` still returns it in full —
only simulation is refused.
