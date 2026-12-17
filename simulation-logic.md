# Simulation Logic

Plain-language notes on how the "what if" engine works — written before any code so Claude Code implements this reasoning instead of inventing its own.

## Goal
Given a real past race and a hypothetical pit strategy for one driver (different lap(s) and/or tire compound(s) than what actually happened), compute what that driver's finishing time and position would likely have been — as a range of outcomes, not a single number, because the pit-lane loss, the measured tire falloff and the driver's lap-to-lap pace are all uncertain and a single deterministic run can't show that.

## Inputs
- Real race's lap-by-lap data (baseline, from `laps` table — `lap_time_seconds`, `position`)
- Real pit stops (baseline, from `pit_stops` table — `lap`, `stop`, `duration_seconds`)
- Real classification (from `race_results` — `finish_time_ms`, `position`, `status`),
  for the delta in Step 6
- The race's derived pace model (`race_pace_models`, `driver_stint_fits`) — computed from
  the `laps` table by Step 0 and cached, not fetched
- A race is identified by `season` + `round`, not a composite id string
- Hypothetical strategy: list of `{ lap, compound_in }` for the one driver being changed
- Everyone else keeps their **actual** strategy — only one driver's strategy is hypothetical per simulation

### The compound asymmetry — read this before implementing Step 1
**Jolpica publishes no tire compound data**, so we do not know which compound any driver
was actually on during any real stint. The consequence runs through the whole engine:

- Compound is known **only** for the hypothetical strategy, because the user picked it.
- The baseline side has **no compound model at all**. Its lap times are the real recorded
  `lap_time_seconds` values, used as-is.

So this is not a like-for-like comparison of two modeled strategies. It is a modeled
strategy compared against recorded reality. Do not try to infer real stint compounds from
pit lap spacing or lap-time trends — that's a guess dressed as data, and it would make the
baseline worse than just using the times that actually happened. **That prohibition still
stands in full.**

What *has* changed (see `degradation-model.md`) is the other half of the old claim. We
used to say we do not know how a given car degraded either, and price every stint from a
fixed per-compound table. We now **measure the magnitude of degradation** from the
driver's own recorded lap times, per race, in Step 0. So:

- **Magnitude** — how fast this car's lap time fell away per lap of tire age — is derived
  from data, and differs per driver, per race.
- **Compound** — which rubber produced that falloff — is still never asserted. The
  compound the user picks only scales the derived magnitude by a ratio (Step 1).

Deriving a slope is not inferring a compound. The two are independent, and only the second
one is forbidden.

## Step 0 — Derive the race's pace model
Runs **once per race**, after all three Jolpica fetches have landed, and is cached in
`race_pace_models` / `driver_stint_fits`. Not per request. Full derivation in
`degradation-model.md`; the shape of it:

1. **Segment stints** from `pit_stops.lap`. A stop on lap L is driven on the old set, so
   L+1 starts the new one.
2. **Filter to green-flag tire pace** — drop lap 1, in-laps, out-laps, laps neutralized by
   a safety car or VSC (detected from the *field median* lap time, since Jolpica has no
   track-status data), and slow one-sided residual outliers (traffic).
3. **Detect conditions at race level.** Two checks: a sustained regime shift in this
   race's field median that isn't a neutralization (a race that *changed* conditions),
   and this race's green pace against the same circuit's pace in other cached races that
   fitted dry (a race that was wet from lights to flag, which has no shift to find).
   Either one flags the race `conditions = 'mixed'`, and such a race is **not simulated
   at all** — see Step 7. Keeping a safety car out of these checks is a *best effort*,
   not a guarantee: a neutralization is told apart from rain by whether the field stays
   bunched (a safety car queues the cars; rain scatters them), which separates every
   case in the cached races but is a threshold on a noisy measurement, so it can be
   wrong in both directions — unusually uniform rain can be filtered away as a
   neutralization and the race then served as dry, and a block whose spread can't be
   measured is left in and may read as weather. See `degradation-model.md` Step B for
   what is measured, where the threshold sits, and what it still misses.
4. **Fit** every driver's stints jointly, pooled across the whole field, to
   `lap_time = base_pace − fuel_effect × lap + degradation × tire_age`. One shared
   fuel coefficient per race, one intercept per driver, one slope per driver-stint.
   Fitting a stint on its own cannot work: within a stint, tire age and lap number differ
   by a constant, so a per-stint slope measures `degradation − fuel_effect` and
   understates degradation by roughly 0.05 s/lap. The pit stop is what separates them.
5. **Gate on quality** — a stint needs 8 usable laps to be `good`, 5 to be `sparse`,
   below that it is `unreliable` and falls through. A driver's degradation is the
   `laps_used`-weighted mean of their fitted stints.

A driver's degradation is then floored at
`max(driver_degradation, 0.5 × field_median_degradation, 0.020)`, at every tier. A fitted
slope near zero is an artefact of the one-sided outlier trim, not a car that doesn't wear
its tires, and taken literally it makes an unsurvivable stint look free. The response
carries `pace_model.degradation_floored` when the floor is what answered.

The floor is applied **again in Step 1, after the compound ratio**, against the effective
per-lap falloff. Applying it only to the medium-equivalent magnitude and then scaling that
by the compound left the bound 40% weaker on a hard tire and 60% stronger on a soft one,
so the thing meant to stop an unsurvivable stint coming out free went missing on exactly
the compound long stints are run on. A floor is a claim about lap time, and it does not
get weaker because the rubber is harder.

The fit also records `max_observed_stint_laps` (the longest tire age *anyone* reached in
the race, which anchors Step 1's extrapolation), `neutralized_laps`, and
`green_reference_pace_seconds` (what other races at this circuit are checked against).

### Fallback tiers
First hit wins, and **which tier answered is returned in the API response** — a tier-4
answer and a tier-1 answer deserve very different confidence in the UI.

| Tier | Source | Catches |
|---|---|---|
| 1 | This driver, this race | The real answer |
| 2 | Their constructor's other car, this race | Driver retired on lap 4, or ran one stint |
| 3 | Field median for this race | At minimum, the circuit and the day's conditions |
| 4 | Generic compound table | Uncached race, or total fit failure |

`conditions = 'mixed'` does **not** fall to tier 4. The race is refused outright (Step 7).

## Step 1 — Tire degradation model
Lap time for the hypothetical driver's changed stints:

```
lap_time = base_pace
         − fuel_effect × lap                       (Step 0, pooled per race)
         + compound_offset                         (fresh-tire pace delta, below)
         + derived_degradation × multiplier[compound] × tire_age
         + excess penalty past the observed envelope
```

**Compound is a multiplier now, not a table lookup.** The derived slope is
compound-agnostic — it measures how this car degraded on whatever it was running — but
the user still picks a compound the driver may never have used, so compound has to keep
meaning something. The magnitude comes from data; the ratio comes from the old table,
normalized to medium = 1.0: soft ×1.6, medium ×1.0, hard ×0.6, intermediate ×1.2,
wet ×0.8. Medium is the model's zero point, and the assumed compound for the opening
stint, which the user never picks.

The **fresh-tire pace offsets stay absolute** (soft −0.30s, medium 0.00, hard +0.40,
intermediate +2.00, wet +5.00) — they're a pace delta, not a falloff, and nothing in the
lap data isolates them. So the old table isn't deleted: its ratios drive tiers 1–3 and
its absolute values are still the tier-4 fallback.

`base_pace` is still a **model parameter, not upstream data** — but it is now a *fitted*
one: the driver's own intercept from the Step 0 solve, i.e. their lap time at tire age 0
with a full fuel load, rather than their median lap time. That removes the old centring
hack (measuring degradation against the driver's mean actual tire age), which existed only
because a median lap time already has real degradation baked into it. Centring
systematically favoured whatever compound the driver actually ran; the fitted intercept
doesn't.

### Extrapolating past the real stint length
Real degradation is convex, so a straight line prices a 40-lap stint as merely mildly
slow — the "unsurvivable stint looks fast" bug. Two envelopes, from this race's data:

| Range | Model | Rationale |
|---|---|---|
| `age ≤ A_driver` | Fitted line, nominal stderr | Directly observed |
| `A_driver < age ≤ A_race` | Fitted line, stderr × 1.5 | Someone ran a set this long here today |
| `age > A_race` | Fitted line + `κ × excess²`, stderr growing per lap | Beyond anything observed |

`A_driver` is the longest tire age this driver reached; `A_race` the longest any driver
reached. Past `A_race`, `excess = age − A_race` and
`κ = 0.35 × field_median_degradation` — scaled off the field, not off this car, and
**not** put through the compound ratio. Scaling it off the car meant a slope near zero
bought a cliff near zero, so the one case the term exists for came out free for exactly
the cars the fit flattered most; scaling it per compound was the same mistake in the other
axis, discounting the extrapolation 40% on hards. The cliff belongs to the tire and the
circuit, which the whole field shares; how fast a car walks toward it is the linear term's
job.

The excess term is a backstop, not the main defence. It only acts past `A_race`, so at a
circuit where somebody did run a long stint — Monza 2024, `A_race = 41` — a 47-lap
hypothetical leaves it just 5 laps to work with and it contributes about a second. The
floor above is what does the work there.

Absurd strategies are **not** rejected — exploring a stupid strategy and watching it be
stupid is the point of the app. The response carries `pace_model.beyond_evidence` so the
frontend can caveat the chart, and the widening distribution does the rest.

## Step 2 — Pit stop penalty
Every pit stop costs a pit-lane loss, sampled per run (one source of run-to-run variance)
and added once on the lap the stop happens. The sample is this race's own recorded stop
durations first: the clean ones (above 0, at most `CLEAN_STOP_CEILING` = 40s, not a
red-flag tyre change), when there are at least `MIN_CLEAN_STOPS` = 5 of them, which every
cached race has. Only a race with fewer falls back to a flat **20–25 seconds**. Which
duration a run gets is picked by that run's uniform draw for the lap (Step 6, pairing).

This penalty models **total pit-lane loss** (entry, stop, exit), which is the same quantity
Jolpica's `PitStops[].duration` measures — Monza 2024 values run ~22–25s for a clean stop
(`gasly` 24.335), with outliers for problem stops (`hulkenberg` 38.875). It is **not** the
2–3s stationary/wheel-gun time. Don't mix the two scales.

Sampling the recorded durations bakes in the circuit's pit-lane length for free.

## Step 3 — Recompute only what changes
Don't resimulate the whole race from scratch. Laps before the first strategy change are identical to baseline. From the first changed lap onward, recompute lap times using Step 1 + Step 2 for the hypothetical driver only.

The two sides now agree much more closely at the boundary lap than they used to, because
the modeled side starts from the driver's own fitted pace rather than a median plus a
generic curve. The seam at `first_changed_lap` should be far less visible on the chart.
It won't vanish: the modeled side is green-flag pace by construction, while the recorded
side contains the traffic that actually happened, so a long modeled tail still reads
slightly optimistic. Neutralizations are no longer part of that gap — Step 5 replays them
on the modeled side too.

## Step 4 — Track position / traffic (undercut-overcut)
This is what makes it a strategy simulator rather than a lap-time calculator:
- Pitting **earlier** than the real strategy = potential undercut — if the hypothetical driver rejoins ahead of a rival who hasn't pitted yet, they can hold that position once the rival does pit.
- Pitting **later** = potential overcut — staying out longer can gain track position if others pit into traffic.
- Resolve without full physics: compare the hypothetical driver's cumulative race time at each lap against every other driver's actual cumulative time at that lap. Lower cumulative time = ahead on track. This produces the lap-by-lap position series used in the Compare view.
- Rivals who retired or were lapped drop out of the comparison partway through — their
  `laps` rows simply end. Use `race_results.laps_completed` / `status` to know a rival is
  gone rather than treating a missing lap as an infinitely slow one, or positions will
  drift upward for free late in the race.

## Step 4b — Positions anchored to the real result
Step 4's raw read (the run's own cumulative time against the field's real times) carries
the model's bias for this driver, which the paired verdict (Step 6) cancels and the
position doesn't. Hungary 2026, Hamilton (real P5), stop 2 on hard: paired +7.8s,
`faster_share` 0.004 (clearly slower), but P1 in 42% of runs. The control runs sit 27s
under his real time, the strategy's median 19.8s under, Norris won 24.5s ahead of him: so
208 of 500 runs came in under Norris's real time and "won". Every returned position is now
read from the real result instead, moved by what the run gained or lost on its control:

- **Finish.** Run *i*'s adjusted time = the driver's real finish time + (run *i* total −
  control run *i* total). Position = official classified position − rivals classified
  ahead whose real time is slower than the adjusted time + rivals classified behind whose
  real time is faster. Only rivals with a finish time on the driver's lap count are
  compared; a car a lap up stays ahead, one a lap down stays behind.
- **Pairs whose order disagrees with their times keep it.** A rival classified ahead with
  a slower real time (or behind with a faster one) is there for a reason no strategy
  changes, so the pair isn't swapped. In the cache today that is only the disqualified
  cars.
- **Disqualified.** A disqualified driver keeps their classified position in every run;
  a disqualified rival is never swapped with. Austin 2023's two disqualified cars carry
  finish times faster than most of the field, so without this the formula would move
  them, and their rivals, even with nothing changed.
- **Chart** (`lap_by_lap`). From the first changed lap on, the same rule per lap: the
  recorded position on that lap, moved by what the chart's run had gained on its matching
  control run by then, against the rivals' recorded cumulative times and positions on
  that lap. A classified driver's last lap reads the finish rule above, on **both**
  lines, so the chart ends on the official result (a penalised driver's grey line drops
  to the classified position on that lap, where it used to stay on the road position).
- **Retired** (no finish time): the finish is the chart's rule on the last lap they ran,
  so a retirement is placed against the cars still running on that lap.
- **The chart's run** is the one with the median paired difference, not the median total
  time. The median-time run can beat its own control while most runs lose, and then the
  chart ends ahead of the real result under a "slower" verdict (77 of 2,937 slower
  simulations did in the check, before this change). Ties go by total time, so the real stops on
  medium, where every difference is 0, still chart the median-time run.

So a zero difference returns the real position exactly, on every lap and at the finish,
and a run at or behind its control never finishes ahead of the real result.
`scripts/check_positions.py` checks this for every cached race and driver.

## Step 5 — Safety car: replay the real ones
The question the app answers is "what if this driver had pitted differently *in this
race*" — and this race's safety cars are part of this race. So there is no random safety
car any more. Step 0 records `neutralized_laps`, the laps actually run behind a safety car
or VSC (plus each restart lap), and every run replays them:

- **Neutralised laps are replayed, not modeled.** On a lap in `neutralized_laps`, the
  hypothetical driver's lap time is the recorded neutralised pace, even after the first
  changed lap: their own recorded time on that lap if it was clean for them (not their
  real in- or out-lap), otherwise the median recorded time on that lap across cars that
  weren't pitting on it. Tire age and compound don't change how fast the field follows a
  safety car.
- **A stop placed on a neutralised lap costs what it really cost in this race.** For every
  car that actually pitted on a neutralised lap, its in-lap plus out-lap minus the
  non-pitting field median on those two laps is one recorded under-SC stop cost; each run
  samples one of them. Double stops and problem stops (over 40s) are left out, as they are
  from the green pit-loss sample. Only if nobody stopped under neutralisation in this race
  does it fall back to a flat 15–18s off the green loss (`SAFETY_CAR_DISCOUNT_RANGE`, never
  below 5s). Stops on green laps pay the full Step 2 loss.

  The flat discount was wrong in both directions: what a stop under a safety car saves
  depends on when in the neutralisation the car came in and where the pit lane sits
  against the queue. Silverstone 2023's real costs were 11.5–32.7s against a flat 12.6s;
  Australia 2024's 10.6–18.9s against a flat 5s.

Why: the modeled side is green-flag pace by construction, so a sampled safety car that
only ever discounted a stop — and never slowed a lap — made any race that really had a
safety car come out a safety car's worth *faster* than reality. Australia 2024 with
Sainz's own stops on laps 16 and 41 simulated 65s quicker than he actually was, almost
all of it the VSC laps 17–18 and 57–58.

This makes the timing of a stop against the real neutralisations a real effect in the
result, which is exactly what strategists plan around. The response reports which laps
were replayed (`neutralized_laps`) and how many submitted stops fall on one
(`stops_under_neutralization`). Detection is Step 0's best effort (`degradation-model.md`
Step B): a neutralisation it misses is modeled as a green lap, one it invents is replayed
at the field's recorded pace for that lap.

**Hand-corrected races.** A confirmed safety car that detection misses can be added by
hand in `CONFIRMED_NEUTRALIZED_LAPS` (`pace_model.py`). It is merged into the detected laps
inside `compute_pace_model`, so the tyre fit drops those laps too. This is a per-race fix,
not a rule change: the detection thresholds and `MODEL_VERSION` stay as they are. The only
entry so far is **2026 Mexico City (round 19), laps 59–63** (59–62 run 1.28–1.44× green
pace, 63 is the restart). That race's backtest (mean |Δ| 122.0s → 9.3s, P10–P90 coverage
0% → 47%) was fixed by hand, so it doesn't count as a blind accuracy test.

## Step 5b — Red flags
A red flag stops the race, and the whole stoppage (20–40 minutes) is booked inside one lap's
recorded time. Replaying it like a safety car isn't enough: on that lap the whole field is
on its out-lap (see below), so there is no clean lap to replay, and the stoppage used to be
modeled at green pace (2026 Italy came out −1897s, 2026 Mexico City −2449s).

- **Detection.** A lap whose field median (every car, out-laps included) is over
  `RED_FLAG_RATIO` (3.0) × the race's `green_reference_pace` is a red-flag lap. Worked out
  when the race loads (`RaceBaseline.red_flag_laps`), not stored, so no migration and no
  refit. Cached dry races peak under 2×; Italy 2026 lap 4 reads 22.7×, Mexico City 2026
  lap 46 reads 29.4×.
- **Only the running order survives.** After the first changed lap, the laps from the red
  flag to the **handover lap** aren't modeled. The handover lap is the last lap of the
  neutralised block the flag sits in (Italy lap 7, Mexico City lap 48), or the driver's
  last lap if that comes first. The driver keeps their position going into the flag
  (cumulative time against the rivals at the end of the lap before it) and follows the
  real cumulative time of that position through the block: the field's real times at
  each lap, the driver's own included, sorted, and the one at that position. The block
  laps' times in `lap_by_lap` are the differences between those.

  The handover isn't at the end of the red-flag lap because the gaps haven't closed by
  then: the field is still 55s (Italy) and 42s (Mexico City) from first to last. They
  close behind the restart safety car one or two laps later (11–14s).
- **Stops inside the block still cost.** A stop after the flag but on or before the
  handover lap is priced as usual (Step 5, a neutralised lap) and added on top of the
  handed-over time, and from that lap the position comes from cumulative time again, so
  it costs places too. Stops before the flag only count through the position going in.
- **The tyre change is free.** Jolpica books the field's red-flag tyre change as a pit
  stop, with no duration, on the lap **before** the red-flag lap (Italy: 21 stops on lap 3,
  flag on lap 4; Mexico City: 14 lead-lap stops on lap 45, flag on lap 46). A stop on the
  red-flag lap or the lap before costs nothing, and both give the same tyre age: a stop
  on the flag lap counts as made on the lap before, which is where Jolpica books the real
  one. A free stop draws no under-SC stop cost either, so for the same seed the two give
  identical runs. These stops don't count as in- or out-laps, so the cars' own laps around the flag
  replay normally, and they are kept out of the pit-loss and under-SC stop-cost samples.

What this means for a strategy, by where the stop goes (Norris, Italy 2026, paired median
vs the replay of his real stop on lap 3): lap 2, +8s (P6 to P16 going in, and the order
holds); laps 3 and 4, 0 (free); laps 5–7, +15 to +17s (an under-SC stop into a field 14s
long, P21 at the handover); laps 8–9, +21 to +22s (a full green stop). Colapinto's are
within 1.5s of these.

Known limits:

- **Real stops land on the real total at the handover lap on average, not exactly.**
  Places really do change under the restart safety car and on the restart lap (Italy
  2026: Colapinto P4 going in, P16 at lap 7). The handover keeps the position going in,
  so a driver who lost places there is handed a faster slot and one who gained is handed
  a slower one. With real laps up to the flag, the error at the handover lap averages
  0.00s in Italy and +0.28s in Mexico City (mean absolute 1.4s and 1.3s, worst 7.9s and
  3.4s). A driver whose position going in matches the one at the handover lands on their
  real total exactly (6 of 21 in Italy, 8 of 18 in Mexico City).
- **Lapped cars.** A car a lap down when the flag comes out takes the stoppage on its own
  lap N−1, and Jolpica books its tyre change on N−2 with no time (Mexico City 2026: five
  cars, changes on lap 44), usually with a second entry on N−1. `RaceBaseline.stop_laps`
  moves that untimed N−2 booking to N−1, the free lap, so it is the one free change, the
  replay of the real stops matches the strategy the Pit Wall seeds (one free change on
  N−1), and the car's lap N−2 is no longer read as an in-lap.
- **A red flag on lap 1** has no order going in, and the car is put on pole. No cached
  race has one.

## Step 6 — Monte Carlo
Run Steps 1–5 end to end **~500 times** per request (1–1000, default 500), each run with
fresh draws for pit loss, degradation and pace noise. Collect:
- Mean and median total race time, and the 10th/90th percentile band
- Distribution of finishing positions (count of runs per finishing position, anchored to
  the classification per Step 4b)
- Delta vs. the actual real-race result — baseline is `race_results.finish_time_ms / 1000`
- A **paired control** and the delta against it (below)

There are **three** sources of run-to-run variance: the pit-loss sample (Step 2, or the
recorded under-SC stop cost from Step 5), degradation, and pace noise. The random safety
car that used to be one is gone — Step 5 replays the real ones.

**Pace noise.** The modeled side is a smooth line; a real stint has traffic phases, tire
management and lap-to-lap scatter. Without this the band only reflected pit-loss and slope
uncertainty, and only 50% of real finishing times landed inside P10–P90. Each run adds,
to every *modeled* green lap (never a replayed neutralised lap or a recorded lap before
the first change):

- one **per-run offset**, drawn once from `Normal(0, σ_run)`, and
- a fresh **per-lap term** from `Normal(0, σ_lap)`.

Both are scaled from the driver's own fit residuals, not chosen by hand: recorded minus
modeled time on their clean green laps (not lap 1, not in/out-laps, not neutralised, same
one-sided trim as the base pace), in lap order, cut into blocks of
`PACE_NOISE_BLOCK_LAPS` = 10. `σ_run` is the spread of the full blocks' means (the slow
part of the error) and `σ_lap` the spread inside blocks. Zero-mean: it widens the band and
leaves the point estimate alone. Fitted degradation and fuel are untouched.

The block length is the one tuned number, and it was chosen on held-out races (4 cached
dry races, classified finishers simulated on their own stop laps, all medium):

| | All drivers: share in P10–P90 | Mean abs delta |
|---|---|---|
| No pace noise | 50% | 9.4s |
| Tuned on Silverstone+Spa (picked 15) → tested on Australia+Monza | 77% | 10.9s |
| Tuned on Australia+Monza (picked 20) → tested on Silverstone+Spa | 66% | 7.9s |
| Committed value, 10 (all 4 races; in-sample) | 81% | 9.4s |

Coverage is flat from 5 to 15 laps and drops by 20, and with 35 drivers per half one
driver is about 3 points of coverage, so the held-out picks are mostly noise. 10 sits in
the middle of that flat range on both halves. Read the held-out 66–77% as the honest
number. Pace noise doesn't move the mean abs delta; what's left of it is real bias:
penalties, problem stops, and Australia running about 14s fast.

Each run also resamples `degradation` from
`Normal(derived, stderr)`, with `stderr` inflated per the Step 1 envelope and the sample
clamped at zero (tires never get faster with age). This is what buys the model its
honesty: a stint inside the observed range returns a tight distribution, while a wild
extrapolation returns one that visibly spans several positions, so the chart communicates
"we don't know" instead of asserting a confident fantasy.

**Paired control.** Every request also simulates the driver's *actual* stop laps, all on
medium (the model's neutral compound), with the same settings and the same seed, and
returns its median and P10–P90 as `control`, plus
`delta_vs_control_seconds = median − control median`.

The delta against the recorded time mixes two things: what the strategy change did, and
how far this model sits from reality for this driver in this race. The backtest showed the
second is several seconds even on a clean race, and around 14s in Australia 2024, as large
as many strategy effects. Two model runs share that bias, so it cancels in the
difference. `delta_vs_actual_seconds` (median run time minus the recorded time, the same
statistic as the headline time) still carries that bias; `delta_vs_control_seconds` is the
one that answers "was this strategy better?".

**The runs are truly paired** (common random numbers). Before any run, each run *i* gets
its draws in a fixed order that doesn't depend on the strategy: a standard normal for the
degradation slope, one for the per-run pace offset, one standard normal per lap (every lap,
used or not) for the lap-to-lap scatter, and one uniform per lap for what a stop on that
lap costs (which recorded pit-lane loss, which under-SC stop cost, or where in the 20–25s
and 15–18s fallback bands). Run *i* of the strategy and run *i* of the control read the
same numbers, each scaled by its own spread (`stderr`, σ_run, σ_lap). Identical strategies
therefore give identical runs and a delta of exactly 0, and a different strategy sees the
same luck: the correlation of the sampled slope between strategy run *i* and control run
*i* is 1.0 (it was −0.05 when both sides read one shared random stream, which a different
strategy consumed differently, so the pairing fell apart after the first run).

That pairing is what the `paired` block reports: run *i* minus control run *i*, its median
and P10–P90, `faster_share`, the fraction of runs where the strategy was strictly
faster, and `slower_share`, the fraction where it was strictly slower (a tie counts in
neither, so identical strategies give 0 for both, not 0.5). With shared luck the spread is
the strategy's own uncertainty, not two independent draws of noise.

**The verdict** (frontend, `simVerdict` in `raceData.js`) reads the `paired` block in
this order:
1. **SAME AS THE REPLAY** when no run was faster and none slower (`faster_share` and
   `slower_share` both 0): every run tied the replay.
2. **TOSS-UP** when the median shows as 0.0s and P10 and P90 both sit within ±0.5s (to
   the tenth, as displayed), whatever the shares: the gaps are too small to call.
3. Otherwise by **win share** = `faster_share` + half the ties, ties being
   `1 − faster_share − slower_share`: ≥ 0.80 CLEARLY FASTER, ≥ 0.60 LEANS FASTER, ≥ 0.40
   TOSS-UP, ≥ 0.20 LEANS SLOWER, below that CLEARLY SLOWER. Counting ties as half keeps a
   mostly tied result from reading as slower: Verstappen, Mexico City 2026, stops 27/45 →
   25/45, is 12.6% faster, 8% slower and 79.4% tied, win share 0.523 (TOSS-UP), where
   `faster_share` alone (0.126) read CLEARLY SLOWER.

Bahrain 2024, Leclerc, one stop on lap 25 on hards, 500 runs: paired median −8.7s, P10/P90
−30.5/+14.5, faster 70% with the shared stream; −7.8s, −13.6/−3.4, faster 95% paired.

Australia 2024, Sainz, 500 runs:

| Strategy | `delta_vs_control` | paired median | paired P10 / P90 | `faster_share` |
|---|---|---|---|---|
| Real stops 16/41, both medium | 0.0 | 0.0 | 0.0 / 0.0 | 0.0 (identical runs) |
| Stop 1 moved to the lap-17 VSC | −5.0 | −5.4 | −8.9 / +0.1 | 0.864 |
| One stop, lap 3 on hards | +44.2 | +43.3 | +31.2 / +65.7 | 0.002 |

**The seed is derived from the request** — SHA-256 over `season`, `round`, `driver_id`,
the strategy sorted by lap, and `num_simulations` (not Python's `hash()`, which is salted
per process). The same request always returns the same numbers, so re-running a strategy
never shows a different answer for no reason. The control uses the same draws.

Return the aggregate stats, one representative lap-by-lap series (the run with the median
paired difference, Step 4b: track position and lap time per lap, pit cost included) for the Compare view chart — don't chart all 500 runs — and the `pace_model` block (tier,
derived degradation, `beyond_evidence`) so the frontend can caveat the result honestly.

If the selected driver retired, `finish_time_ms` is `null` and there is no time delta to
compute. Either reject the request (400) or return the position distribution with a null
delta — decide once and make the frontend match.

## Step 7 — Refuse what can't be modeled
If Step 0 flagged the race `conditions = 'mixed'`, the simulation does not run at all. It
returns **409** with a structured body (`api-contract.md`) rather than falling back to the
generic compound table.

Falling back would return a plausible-looking number for a race where the tire model has
no purchase, and a confident wrong answer is worse than a refusal the frontend can explain.
This is a *race*-level refusal, not a strategy-level one: nothing the user picked is
invalid, so it is deliberately not a 400.

## Explicitly out of scope for v1
- Multi-driver hypothetical changes in the same simulation
- Weather. Detected at race level (Step 0) and refused (Step 7); never modeled
- Full wheel-to-wheel overtaking physics — position swaps are inferred from cumulative time only
- Real stint compounds — unavailable from Jolpica. Adding them means a second data source
  (FastF1 publishes them); until then the baseline stays "recorded lap times", not a
  compound model
- Cross-race or season-long degradation priors. More stable, but they would erase exactly
  the race-to-race variation the derived model exists to capture
- Quadratic degradation *inside* the observed range — most stints don't have the laps for it

**No longer out of scope:** per-driver pace and degradation variance. That used to read
"driver skill/pace variance beyond what's in the real lap data", and it is now explicitly
*in* the model — measured per driver, per race, from the real lap data (Step 0).