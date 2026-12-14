"""Monte Carlo pit-strategy simulation.

Implements simulation-logic.md steps 0-6 against a `RaceBaseline` loaded from the
Postgres cache. The asymmetry that shapes the whole module: **compound is known only
for the hypothetical strategy**, because the user picked it. The baseline side has no
compound model at all - it is the driver's recorded `lap_time_seconds` values, used
as-is. So this compares a modeled strategy against recorded reality, not two models.

What the compound table no longer does is set the *magnitude* of tire falloff. That is
measured per driver per race from their own lap times by `app.pace_model` (Step 0) and
reaches this module on `baseline.pace_model`; the table is demoted to supplying the
*ratio* between compounds, plus the fresh-tire pace offsets, plus the tier-4 fallback
for a race with no fit. We still never assert which compound produced a real stint.

Nothing here touches the database or the network; it takes a baseline in and returns
a `SimulationResponse`.
"""

from __future__ import annotations

import hashlib
import json
import random
from bisect import bisect_left
from dataclasses import dataclass, replace
from statistics import fmean, median, pstdev, quantiles, stdev

from app.pace_model import (
    CONDITIONS_MIXED,
    DEFAULT_FUEL_EFFECT,
    QUALITY_GOOD,
    QUALITY_SPARSE,
    RacePaceModel,
    segment_stints,
)
from app.repository import RaceBaseline
from app.schemas import (
    COMPOUNDS,
    ControlSummary,
    LapComparison,
    PairedSummary,
    PaceModelInfo,
    SimulationRequest,
    SimulationResponse,
    SimulationSummary,
    StrategyStop,
)

__all__ = ["InvalidStrategyError", "UnsupportedConditionsError", "run_simulation"]


class InvalidStrategyError(ValueError):
    """The request can't be simulated. Surfaces as a 400."""


class UnsupportedConditionsError(RuntimeError):
    """The *race* can't be simulated - wet/mixed conditions. Surfaces as a 409.

    Distinct from `InvalidStrategyError` on purpose: nothing about the user's strategy
    is wrong, so the frontend must say "we can't model this race" rather than "fix your
    pit laps". See api-contract.md.
    """


# --- Step 1: tire degradation model ---------------------------------------
# (lap-time offset vs. the driver's own fresh-tire pace, degradation seconds per lap).
# The offsets stay absolute: they are a pace delta, and nothing in the lap data isolates
# them. The degradation column is now used two ways - as the ratio between compounds for
# tiers 1-3, and as the absolute fallback for tier 4.
COMPOUND_MODEL: dict[str, tuple[float, float]] = {
    "soft": (-0.30, 0.080),
    "medium": (0.00, 0.050),
    "hard": (0.40, 0.030),
    "intermediate": (2.00, 0.060),
    "wet": (5.00, 0.040),
}

# The opening stint's compound is unknowable: the user only picks what goes *on* at
# each stop. Medium is the neutral assumption, and it is the model's zero point.
STARTING_COMPOUND = "medium"

# Step F: compound as a multiplier on the derived degradation, normalised so that the
# medium tire is 1.0. Derived from COMPOUND_MODEL rather than written out again, so the
# ratios can never drift from the absolute values the tier-4 fallback still uses.
COMPOUND_DEGRADATION_MULTIPLIER: dict[str, float] = {
    compound: degradation / COMPOUND_MODEL[STARTING_COMPOUND][1]
    for compound, (_offset, degradation) in COMPOUND_MODEL.items()
}

# --- Step G: extrapolating past the observed envelope ---------------------
# Past the longest stint anyone ran in this race, degradation stops being linear and
# picks up a quadratic excess term.
#
# Scaled off the *field median* degradation, not the driver's own slope. Scaling it off
# the driver was self-defeating: a car the fit flattered at 0.004 s/lap got an
# extrapolation penalty of roughly zero, so the one case the term exists for - a stint
# far longer than anyone actually ran - came out free for exactly the cars whose slope
# we trust least. The cliff is a property of the tire and the circuit, which the field
# shares; how fast a car walks toward it is what the linear term is for.
# Still a judgement call, not calibrated against a real long-stint race.
EXCESS_CURVATURE = 0.35

# --- Floor on the derived degradation --------------------------------------
# A fitted slope near zero is a measurement artefact, not a car that does not wear its
# tires: one-sided outlier trimming shaves the slow end off a stint, and a driver who
# spent it managing pace leaves no falloff to measure. Taken literally it says a 47-lap
# Monza stint costs nothing, which beat the same car's real two-stop race by 11 seconds.
#
# So the derived number is floored at whichever is largest:
#   - the fitted slope itself (the floor never lowers an honest measurement),
#   - half the field median for this race (circuit- and day-specific), and
#   - an absolute minimum, for a race where the whole field fitted flat.
DEGRADATION_FLOOR_FIELD_SHARE = 0.5
DEGRADATION_FLOOR_ABSOLUTE = 0.020
# How much less we trust the slope outside the observed range. 1.5x between the
# driver's own longest stint and the field's, then growing per lap beyond that.
UNOBSERVED_STDERR_INFLATION = 1.5
BEYOND_EVIDENCE_STDERR_GROWTH = 0.1
# A fit with no data behind it still has to express *some* doubt, or 500 Monte Carlo
# runs of the generic table produce a suspiciously tight distribution.
GENERIC_DEGRADATION_STDERR = 0.02
# A stint fitted from 5-7 laps is usable, but not as trustworthy as one from 8+.
SPARSE_STDERR_INFLATION = 1.5
# Tier 3 is a race-wide number applied to a specific car, so widen it further.
FIELD_MEDIAN_STDERR_INFLATION = 2.0

# --- Step 2: pit stop penalty ---------------------------------------------
PIT_PENALTY_RANGE = (20.0, 25.0)
# Real durations above this are problem stops (Monza 2024: hulkenberg 38.875), not the
# circuit's pit-lane loss. Sampling them would model a botched stop as the norm.
CLEAN_STOP_CEILING = 40.0
MIN_CLEAN_STOPS = 5

# --- Step 5: safety car ----------------------------------------------------
# No random safety cars: the race's real neutralised laps (Step 0) are replayed in
# every run, and a stop placed on one of them is priced from what stopping under that
# neutralisation really cost the cars that did it (`_neutralized_stop_costs`).
# Fallback only, for a race where nobody stopped under it: a stop taken under a safety
# car costs much less relative to the field.
SAFETY_CAR_DISCOUNT_RANGE = (15.0, 18.0)
# ...but never nothing: the driver still drives the pit lane.
MIN_EFFECTIVE_PIT_LOSS = 5.0

# --- Step 6: pace noise ----------------------------------------------------
# Residuals of the driver's own clean laps are cut into blocks of this many laps. The
# spread of the block means is the slow part of the pace error, drawn once per run;
# what's left inside the blocks is the lap-to-lap part. Tuned on a held-out split of
# the cached races (simulation-logic.md Step 6).
PACE_NOISE_BLOCK_LAPS = 10

# Laps this much slower than the driver's raw median are safety-car, traffic or
# pit-affected, and don't represent green-flag pace.
GREEN_FLAG_TOLERANCE = 1.07


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------


def validate_strategy(strategy: list[StrategyStop], total_laps: int) -> None:
    """Contract's 400 cases: pit lap outside race length, unknown compound."""
    seen: set[int] = set()
    for stop in strategy:
        if stop.compound_in not in COMPOUNDS:
            raise InvalidStrategyError(
                f"Unknown compound {stop.compound_in!r}. Expected one of: "
                f"{', '.join(COMPOUNDS)}."
            )
        if not 1 <= stop.lap <= total_laps:
            raise InvalidStrategyError(
                f"Pit lap {stop.lap} is outside the race length (1-{total_laps})."
            )
        if stop.lap in seen:
            raise InvalidStrategyError(f"Two pit stops on the same lap ({stop.lap}).")
        seen.add(stop.lap)


# ---------------------------------------------------------------------------
# Step 1 helpers - pace and tire age
# ---------------------------------------------------------------------------


def _tire_age_by_lap(total_laps: int, pit_laps: set[int]) -> dict[int, int]:
    """Laps already on the current set at the start of each lap.

    A stop on lap L happens during lap L, so L is driven on the old set and L+1 is the
    first lap on the new one.
    """
    ages: dict[int, int] = {}
    age = 0
    for lap in range(1, total_laps + 1):
        ages[lap] = age
        age = 0 if lap in pit_laps else age + 1
    return ages


def _fuel_corrected_base_pace(
    lap_times: dict[int, float],
    pit_laps: set[int],
    neutralized: set[int],
    fuel_effect: float,
    degradation: float,
    final_lap: int,
) -> float | None:
    """The driver's fresh-tire pace at lap 0, from their own laps.

    Used when the joint fit produced no intercept for this driver - they retired too
    early, or every stint fell below the quality gate. Each usable lap is corrected back
    to a common reference (`t + fuel * lap - degradation * age`) and the median taken,
    so it is the same quantity the fitted intercept is, just measured with a borrowed
    degradation instead of one of their own.

    Returns None when the driver has no usable lap at all.
    """
    ages = _tire_age_by_lap(final_lap, pit_laps)
    corrected = [
        seconds + fuel_effect * lap - degradation * ages.get(lap, 0)
        for lap, seconds in lap_times.items()
        if lap != 1
        and lap not in pit_laps
        and lap - 1 not in pit_laps
        and lap not in neutralized
    ]
    if not corrected:
        # Last resort: every lap they ran was an in-lap, an out-lap or neutralized.
        corrected = [
            seconds + fuel_effect * lap for lap, seconds in lap_times.items() if lap != 1
        ]
    if not corrected:
        return None
    raw = median(corrected)
    # Traffic and mistakes only ever slow a lap down, so trim one-sided.
    clean = [value for value in corrected if value <= raw * GREEN_FLAG_TOLERANCE]
    return median(clean) if clean else raw


@dataclass(frozen=True)
class Degradation:
    """A degradation estimate plus where in the fallback chain it came from."""

    per_lap: float
    stderr: float
    tier: int
    source: str  # driver | team-mate | field | generic
    source_driver_id: str | None
    # The physical floor `per_lap` was held at, so the Monte Carlo resampling can be
    # held at the same place rather than sampling its way back under it.
    floor: float = 0.0
    # True when the floor is what produced `per_lap` - i.e. the fitted slope was lower.
    # Reported to the caller: a floored number is a bound, not a measurement.
    floored: bool = False


def _driver_degradation(
    model: RacePaceModel, driver_id: str, tier: int, source: str
) -> Degradation | None:
    """The `laps_used`-weighted mean of one driver's fitted stints, or None.

    Good stints are preferred outright. A driver with only sparse ones still gets an
    answer - the design calls sparse "usable, but with inflated stderr" - rather than
    dropping a tier for the sake of three missing laps.
    """
    for quality, inflation in ((QUALITY_GOOD, 1.0), (QUALITY_SPARSE, SPARSE_STDERR_INFLATION)):
        stints = [
            stint
            for stint in model.stints
            if stint.driver_id == driver_id
            and stint.quality == quality
            and stint.degradation_per_lap is not None
            and stint.laps_used > 0
        ]
        if not stints:
            continue
        weight = sum(stint.laps_used for stint in stints)
        per_lap = sum(s.degradation_per_lap * s.laps_used for s in stints) / weight
        # Independent stints, so the weighted mean's variance is the weighted sum of
        # theirs. One long stint therefore buys more confidence than two short ones.
        variance = sum(((s.degradation_stderr or 0.0) * s.laps_used) ** 2 for s in stints)
        return Degradation(
            per_lap=per_lap,
            stderr=(variance**0.5 / weight) * inflation,
            tier=tier,
            source=source,
            source_driver_id=driver_id,
        )
    return None


def _field_stderr(model: RacePaceModel) -> float:
    errors = [
        stint.degradation_stderr
        for stint in model.stints
        if stint.quality == QUALITY_GOOD and stint.degradation_stderr is not None
    ]
    base = median(errors) if errors else GENERIC_DEGRADATION_STDERR
    return base * FIELD_MEDIAN_STDERR_INFLATION


def _degradation_floor(model: RacePaceModel | None) -> float:
    """The smallest degradation this race is willing to believe in.

    Half the field median where there is one - a car really can be gentler on its tires
    than the field, just not by an order of magnitude - and an absolute minimum
    otherwise, for a race where the fit came back flat across the board.
    """
    field = None if model is None else model.field_median_degradation
    share = 0.0 if field is None else DEGRADATION_FLOOR_FIELD_SHARE * field
    return max(DEGRADATION_FLOOR_ABSOLUTE, share)


def _floored(estimate: Degradation, floor: float) -> Degradation:
    """`estimate` held at `floor`, recording that the floor is what answered."""
    if estimate.per_lap >= floor:
        return replace(estimate, floor=floor, floored=False)
    return replace(estimate, per_lap=floor, floor=floor, floored=True)


def resolve_degradation(baseline: RaceBaseline, driver_id: str) -> Degradation:
    """Step E: driver -> team-mate -> field median -> generic compound table.

    First hit wins, and which tier answered is reported to the caller: a tier-4 number
    and a tier-1 number deserve very different confidence in the UI.

    `per_lap` is always a medium-equivalent magnitude, whichever tier produced it - the
    compound multiplier is applied later, in `PaceModel.effective_degradation`.

    Whatever the tier returns is then floored (`_degradation_floor`). The floor applies
    to every tier on purpose: a near-zero answer is no more believable because it was
    measured off a team-mate than off the driver themselves.

    Note the floor is recorded on the estimate as well as applied to it. It has to be
    applied *again* after the compound ratio - see `PaceModel.effective_degradation` -
    or a hard tire keeps only 60% of the bound.
    """
    model = baseline.pace_model
    floor = _degradation_floor(model)
    if model is not None:
        own = _driver_degradation(model, driver_id, tier=1, source="driver")
        if own is not None:
            return _floored(own, floor)

        # Tier 2. The team-mate ran the same car on the same track on the same day,
        # which beats a generic curve even though team-mates genuinely differ in tire
        # management. Pick the one with the most evidence behind them.
        candidates = [
            estimate
            for mate in baseline.team_mates(driver_id)
            if (estimate := _driver_degradation(model, mate, tier=2, source="team-mate"))
            is not None
        ]
        if candidates:
            return _floored(min(candidates, key=lambda estimate: estimate.stderr), floor)

        if model.field_median_degradation is not None:
            return _floored(
                Degradation(
                    per_lap=model.field_median_degradation,
                    stderr=_field_stderr(model),
                    tier=3,
                    source="field",
                    source_driver_id=None,
                ),
                floor,
            )

    return _floored(
        Degradation(
            per_lap=COMPOUND_MODEL[STARTING_COMPOUND][1],
            stderr=GENERIC_DEGRADATION_STDERR,
            tier=4,
            source="generic",
            source_driver_id=None,
        ),
        floor,
    )


@dataclass(frozen=True)
class PaceModel:
    """Lap time as a function of lap number, tire age and compound.

    `lap_time = pace_at_lap_zero - fuel_effect * lap + offset + effective_deg * age`

    No centring hack any more. The old model started from the driver's median lap time,
    which already had real degradation baked into it, so `deg * age` had to be measured
    against their average tire age or every hypothetical strategy came out slower for
    free. `pace_at_lap_zero` is a *fitted* fresh-tire pace, so degradation is added from
    zero and the compound comparison is no longer skewed toward whatever the driver
    happened to run.
    """

    pace_at_lap_zero: float
    fuel_effect: float
    degradation: Degradation
    # What the Step G excess term is scaled off: the field's median falloff in this
    # race, not this car's. The cliff belongs to the tire and the circuit.
    field_degradation: float
    # Step G envelopes: the longest tire age this driver reached, and the longest any
    # driver reached, in this race.
    max_driver_age: int
    max_race_age: int

    def effective_degradation(
        self, compound: str, degradation: float, floor: float = 0.0
    ) -> float:
        """Step F: the derived magnitude, scaled by the compound's ratio, then floored.

        Tier 4 needs no special case. Its `degradation` is the table's own medium value
        and the multipliers are that table normalised by it, so this reproduces the
        generic absolute numbers exactly - and, unlike a direct table lookup, still
        responds to the Monte Carlo resampling instead of being a fixed constant.

        **The floor lands here, after the compound ratio, not before it.** Applying it to
        the medium-equivalent magnitude and then scaling that down left the floor doing
        60% of its job on a hard tire and 160% of it on a soft one - so the bound that is
        supposed to stop an unsurvivable stint coming out free went missing on exactly
        the compound long stints are run on. A 47-lap Monza stint reached the flag having
        lost 0.8s of pace on hards against 2.2s on softs, from the same floored slope.

        The floor is a statement about lap time - "no tire at this circuit falls away
        more slowly than this" - and a statement about lap time does not get 40% weaker
        because the rubber is harder. `max` only ever raises, so a measured slope that
        already clears the floor on its own compound is untouched.
        """
        scaled = max(0.0, degradation) * COMPOUND_DEGRADATION_MULTIPLIER[compound]
        return max(scaled, floor)

    def lap_time(self, compound: str, age: int, lap: int, degradation: float) -> float:
        offset, _ = COMPOUND_MODEL[compound]
        falloff = self.effective_degradation(compound, degradation, self.degradation.floor)
        penalty = falloff * age
        if age > self.max_race_age:
            # Beyond anything observed in this race the linear model is the bug we are
            # fixing, so add a quadratic excess term. Smooth rather than a hard cliff:
            # placing a cliff needs the compound, and we don't have it.
            #
            # Scaled off the field's raw falloff, so the term survives a car whose own
            # slope is near zero - which is precisely the car that would otherwise be
            # handed a free unsurvivable stint. Deliberately *not* run through the
            # compound ratio: the comment above it has always said the cliff belongs to
            # the tire and the circuit, which the field shares, and scaling it per
            # compound contradicted that - it discounted the extrapolation 40% on hards,
            # the compound a stint this long would actually be run on.
            excess = age - self.max_race_age
            penalty += EXCESS_CURVATURE * max(0.0, self.field_degradation) * excess**2
        return self.pace_at_lap_zero - self.fuel_effect * lap + offset + penalty

    def stderr_for(self, max_age: int) -> float:
        """How much the slope is resampled by, widening outside the observed range."""
        if max_age <= self.max_driver_age:
            return self.degradation.stderr
        if max_age <= self.max_race_age:
            return self.degradation.stderr * UNOBSERVED_STDERR_INFLATION
        excess = max_age - self.max_race_age
        return self.degradation.stderr * (
            UNOBSERVED_STDERR_INFLATION + BEYOND_EVIDENCE_STDERR_GROWTH * excess
        )


def _max_stint_age(pit_laps: list[int], last_lap: int) -> int:
    return max((end - start for start, end in segment_stints(pit_laps, last_lap)), default=0)


def _build_pace_model(baseline: RaceBaseline, driver_id: str, final_lap: int) -> PaceModel:
    model = baseline.pace_model
    degradation = resolve_degradation(baseline, driver_id)
    fuel_effect = model.fuel_effect_per_lap if model is not None else DEFAULT_FUEL_EFFECT
    neutralized = set(model.neutralized_laps) if model is not None else set()
    actual_pit_laps = sorted(baseline.stop_laps(driver_id))

    # `base_pace_seconds` is the fitted lap time at tire age 0 on the stint's first lap,
    # so undoing the fuel term recovers the driver's single lap-zero intercept.
    intercepts: list[tuple[float, int]] = []
    if model is not None:
        for stint in model.stints:
            if stint.driver_id == driver_id and stint.fitted and stint.base_pace_seconds:
                intercepts.append(
                    (stint.base_pace_seconds + fuel_effect * stint.start_lap, stint.laps_used)
                )

    if intercepts:
        weight = sum(laps for _, laps in intercepts)
        pace_at_lap_zero = sum(value * laps for value, laps in intercepts) / weight
    else:
        pace_at_lap_zero = _fuel_corrected_base_pace(
            baseline.lap_times.get(driver_id, {}),
            set(actual_pit_laps),
            neutralized,
            fuel_effect,
            # Correct with the neutral compound's falloff: we don't know what they ran.
            max(0.0, degradation.per_lap),
            final_lap,
        )
        if pace_at_lap_zero is None:
            raise InvalidStrategyError(
                f"No usable green-flag laps for {driver_id} in {baseline.season} "
                f"round {baseline.round}, so there is no pace to model from."
            )

    max_race_age = (
        model.max_observed_stint_laps
        if model is not None and model.max_observed_stint_laps
        else max(
            (
                _max_stint_age(laps, min(baseline.total_laps, baseline.laps_completed.get(rid, 0)))
                for rid, laps in baseline.pit_laps.items()
            ),
            default=final_lap,
        )
    )
    max_driver_age = _max_stint_age(actual_pit_laps, final_lap)

    # No fitted field median (an unfitted race, or one where nothing passed the quality
    # gate) leaves the generic table's medium value, which is what tier 4 uses anyway.
    field_degradation = (
        model.field_median_degradation
        if model is not None and model.field_median_degradation is not None
        else COMPOUND_MODEL[STARTING_COMPOUND][1]
    )

    return PaceModel(
        pace_at_lap_zero=pace_at_lap_zero,
        fuel_effect=fuel_effect,
        degradation=degradation,
        # Never below what this car is credited with: a car dirtier on its tires than
        # the field should not fall off the cliff more gently than the field does.
        field_degradation=max(field_degradation, degradation.per_lap),
        max_driver_age=max_driver_age,
        max_race_age=max(max_race_age, max_driver_age),
    )


# ---------------------------------------------------------------------------
# Step 4 helpers - rival cumulative times
# ---------------------------------------------------------------------------


def _rival_cumulative_times(
    baseline: RaceBaseline, driver_id: str, final_lap: int
) -> dict[int, list[float]]:
    """Sorted rival cumulative race times per lap, for the position lookup.

    A rival is only in a lap's list if they have a `laps` row for it: retired and
    lapped-out rivals drop out from that point rather than counting as infinitely slow.
    """
    per_lap: dict[int, list[float]] = {lap: [] for lap in range(1, final_lap + 1)}
    for rival_id, times in baseline.lap_times.items():
        if rival_id == driver_id:
            continue
        cumulative = 0.0
        for lap in range(1, final_lap + 1):
            lap_time = times.get(lap)
            if lap_time is None:
                break  # their race ended here
            cumulative += lap_time
            per_lap[lap].append(cumulative)
    for laps in per_lap.values():
        laps.sort()
    return per_lap


def _red_flag_field(
    baseline: RaceBaseline,
    driver_id: str,
    rival_times: dict[int, list[float]],
    final_lap: int,
) -> dict[int, tuple[int, list[float]]]:
    """Step 5b: lap -> (its red flag, the field's real cumulative times at that lap).

    Covers each red-flag lap through its handover lap: the last lap of the neutralised
    block the flag sits in (the gaps only close behind the restart safety car), or the
    driver's last lap if that comes first. Sorted, so index i is the real time of
    position i+1. The driver's own real time is in it, so on the real strategy they keep
    their own slot and land on their own real total.
    """
    neutralized = set(baseline.pace_model.neutralized_laps) if baseline.pace_model else set()
    own = baseline.lap_times.get(driver_id, {})
    field: dict[int, tuple[int, list[float]]] = {}
    for flag in baseline.red_flag_laps:
        handover = flag
        while handover + 1 in neutralized:
            handover += 1
        for lap in range(flag, min(handover, final_lap) + 1):
            times = list(rival_times[lap])
            if all(n in own for n in range(1, lap + 1)):
                times.append(sum(own[n] for n in range(1, lap + 1)))
            if times:
                field[lap] = (flag, sorted(times))
    return field


# ---------------------------------------------------------------------------
# Steps 2, 3, 5 - one Monte Carlo run
# ---------------------------------------------------------------------------


def _sample_pit_loss(baseline: RaceBaseline, rng: random.Random) -> float:
    """Total pit-lane loss for one stop (entry, stop, exit) - not wheel-gun time.

    Prefers the durations actually recorded for this race, which bakes in the circuit's
    pit-lane length for free, and falls back to the flat 20-25s band.
    """
    clean = [
        d
        for lap, d in baseline.pit_durations
        if 0 < d <= CLEAN_STOP_CEILING and lap not in baseline.free_stop_laps
    ]
    if len(clean) >= MIN_CLEAN_STOPS:
        return rng.choice(clean)
    return rng.uniform(*PIT_PENALTY_RANGE)


def _clean_lap(baseline: RaceBaseline, driver_id: str, lap: int) -> bool:
    """Not this driver's real in-lap or out-lap. A red-flag tyre change doesn't count:
    it is made parked in the pit lane during the stoppage, not on a lap."""
    pits = baseline.real_stops(driver_id)
    return lap not in pits and lap - 1 not in pits


def _field_pace(baseline: RaceBaseline, lap: int) -> float | None:
    """Median recorded time on `lap` over the cars that weren't pitting on it."""
    field = [
        times[lap]
        for rid, times in baseline.lap_times.items()
        if lap in times and _clean_lap(baseline, rid, lap)
    ]
    return median(field) if field else None


def _neutralized_pace(
    baseline: RaceBaseline, driver_id: str, laps: set[int]
) -> dict[int, float]:
    """Step 5: what each real neutralised lap actually took, replayed in every run.

    The driver's own recorded time when the lap was clean for them; otherwise (their
    real in- or out-lap, or no row) `_field_pace`. A modeled lap is green-flag pace by
    construction, so without this a race that had a safety car comes out a safety
    car's worth faster than reality.
    """
    own = baseline.lap_times.get(driver_id, {})
    pace: dict[int, float] = {}
    for lap in sorted(laps):
        if lap in own and _clean_lap(baseline, driver_id, lap):
            pace[lap] = own[lap]
        elif (field := _field_pace(baseline, lap)) is not None:
            pace[lap] = field
    return pace


def _neutralized_stop_costs(baseline: RaceBaseline, neutralized: set[int]) -> list[float]:
    """Step 5: what a stop under this race's SC/VSC really cost the cars that made one.

    In-lap plus out-lap, minus `_field_pace` on those two laps - the reference the
    replay falls back to - so a sampled cost sits on top of the replayed laps like for
    like. A flat discount off the green pit loss got this badly wrong in both
    directions: it depends on when in the neutralisation the car came in and how the
    pit lane sits against the queue, which only this race's own stops know. Double
    stops and problem stops (above `CLEAN_STOP_CEILING`) are left out, as they are from
    the green pit-loss sample, and so are red-flag tyre changes, which cost nothing.
    """
    costs: list[float] = []
    for rid, recorded in baseline.pit_laps.items():
        times = baseline.lap_times.get(rid, {})
        pit_laps = baseline.real_stops(rid)
        for lap in recorded:
            if lap not in pit_laps or lap not in neutralized:
                continue
            if lap + 1 in pit_laps or lap - 1 in pit_laps:
                continue
            if lap not in times or lap + 1 not in times:
                continue
            refs = (_field_pace(baseline, lap), _field_pace(baseline, lap + 1))
            if None in refs:
                continue
            cost = times[lap] + times[lap + 1] - refs[0] - refs[1]
            if 0 < cost <= CLEAN_STOP_CEILING:
                costs.append(cost)
    return costs


def _pace_noise(
    baseline: RaceBaseline,
    driver_id: str,
    pace: PaceModel,
    final_lap: int,
    neutralized: set[int],
) -> tuple[float, float]:
    """Step 6: (per-run offset sd, per-lap sd), from the driver's own fit residuals.

    Residual = recorded minus modeled time on the driver's clean green laps, in lap
    order, against the same pace model the runs use. The modeled side is a smooth line;
    the real one has traffic phases, management and lap-to-lap scatter, and without
    this the band only reflected pit-loss and slope uncertainty - far too narrow.

    Blocks of `PACE_NOISE_BLOCK_LAPS`: the spread of the full blocks' means is the slow
    part, applied as one offset per run; deviations inside blocks are the per-lap
    part. Fewer than two full blocks leaves no offset. Zero-mean by construction - this
    widens the band, it doesn't move the point estimate.
    """
    times = baseline.lap_times.get(driver_id, {})
    pits = baseline.stop_laps(driver_id)
    ages = _tire_age_by_lap(final_lap, pits)
    laps = [
        lap
        for lap in sorted(times)
        if 1 < lap <= final_lap and lap not in neutralized and _clean_lap(baseline, driver_id, lap)
    ]
    if len(laps) < 2:
        return 0.0, 0.0
    # Same one-sided trim as `_fuel_corrected_base_pace`: a lap this far off isn't pace.
    ceiling = median(times[lap] for lap in laps) * GREEN_FLAG_TOLERANCE
    residuals = [
        times[lap] - pace.lap_time(STARTING_COMPOUND, ages[lap], lap, pace.degradation.per_lap)
        for lap in laps
        if times[lap] <= ceiling
    ]
    size = PACE_NOISE_BLOCK_LAPS
    blocks = [residuals[i : i + size] for i in range(0, len(residuals), size)]
    means = [fmean(block) for block in blocks if len(block) == size]
    within = [r - fmean(block) for block in blocks if len(block) > 1 for r in block]
    return (
        stdev(means) if len(means) >= 2 else 0.0,
        pstdev(within) if within else 0.0,
    )


@dataclass
class _Run:
    total_time: float
    positions: list[int]  # index i -> position on lap i+1, from `first_changed_lap` on
    lap_times: list[float]  # index i -> lap i+1, every lap, pit penalty included


def _simulate_once(
    *,
    strategy_laps: dict[int, str],
    pace: PaceModel,
    sampled_degradation: float,
    actual_lap_times: dict[int, float],
    rival_times: dict[int, list[float]],
    first_changed_lap: int,
    final_lap: int,
    baseline: RaceBaseline,
    neutral_pace: dict[int, float],
    neutral_stop_costs: list[float],
    pace_noise: tuple[float, float],
    red_flag_field: dict[int, tuple[int, list[float]]],
    rng: random.Random,
) -> _Run:
    """One end-to-end run of steps 1-6."""
    # Step 2 + 5: price each stop. One placed on a lap the race really ran neutralised
    # costs what stopping under it cost the cars that did; stops on green laps pay the
    # full pit-lane loss.
    penalties = {lap: _sample_pit_loss(baseline, rng) for lap in strategy_laps}
    for lap in strategy_laps:
        # A free stop draws nothing more, so free stops on either free lap stay identical.
        if lap not in neutral_pace or lap in baseline.free_stop_laps:
            continue
        if neutral_stop_costs:
            penalties[lap] = rng.choice(neutral_stop_costs)
        else:
            discounted = penalties[lap] - rng.uniform(*SAFETY_CAR_DISCOUNT_RANGE)
            penalties[lap] = max(MIN_EFFECTIVE_PIT_LOSS, discounted)
    # Step 5b: the tyre change made during a red-flag stoppage is free.
    for lap in strategy_laps:
        if lap in baseline.free_stop_laps:
            penalties[lap] = 0.0

    # Step 6: this run's slow pace error, then fresh lap-to-lap scatter per lap below.
    offset_sd, lap_sd = pace_noise
    run_offset = rng.gauss(0.0, offset_sd)

    # A free change on the red-flag lap is the same change as one booked on the lap
    # before it (where Jolpica puts it), so it gives the same tyre age.
    flags = set(baseline.red_flag_laps)
    ages = _tire_age_by_lap(
        final_lap, {lap - 1 if lap in flags else lap for lap in strategy_laps}
    )
    cumulative = 0.0
    positions: list[int] = []
    compound = STARTING_COMPOUND
    slot: int | None = None  # the position held through a red-flag block
    block_cost = 0.0  # stops made inside that block, carried on top of the handover

    lap_times: list[float] = []

    for lap in range(1, final_lap + 1):
        position = None
        if lap < first_changed_lap:
            # Step 3: identical to baseline, so don't re-model it.
            seconds = actual_lap_times.get(
                lap, pace.lap_time(compound, ages[lap], lap, sampled_degradation)
            )
        elif lap in red_flag_field:
            # Step 5b: a red flag wipes the gaps and keeps only the running order. Take
            # the position going into the flag and follow the real cumulative time of
            # that position to the handover lap, plus any stop made inside the block.
            flag, field = red_flag_field[lap]
            if slot is None:
                # ponytail: a lap-1 red flag has no order going in and puts the car on
                # pole; read the grid if a cached race ever needs it.
                slot = 1 + bisect_left(
                    rival_times.get(flag - 1, []), sum(lap_times[: flag - 1])
                )
            position = min(slot, len(field))
            seconds = field[position - 1] + block_cost - cumulative
        elif lap in neutral_pace:
            # Step 5: a real neutralised lap is replayed, not modeled - tires and
            # strategy don't change how fast the field follows a safety car.
            seconds = neutral_pace[lap]
        else:
            seconds = (
                pace.lap_time(compound, ages[lap], lap, sampled_degradation)
                + run_offset
                + rng.gauss(0.0, lap_sd)
            )
        # A stop is a stop on any lap - before the first change too, or a hypothetical
        # stop there would be free.
        if lap in strategy_laps:
            seconds += penalties[lap]
            if slot is not None:
                block_cost += penalties[lap]
        cumulative += seconds
        lap_times.append(seconds)
        if lap >= first_changed_lap:
            # Step 4: lower cumulative time = ahead on track. Inside a red-flag block
            # the order is frozen at the position taken in, until a stop costs places.
            if position is None or block_cost:
                position = 1 + bisect_left(rival_times[lap], cumulative)
            positions.append(position)
        if lap in red_flag_field and lap + 1 not in red_flag_field:
            slot, block_cost = None, 0.0

        if lap in strategy_laps:
            compound = strategy_laps[lap]

    return _Run(total_time=cumulative, positions=positions, lap_times=lap_times)


def _first_changed_lap(
    strategy_laps: dict[int, str], actual_pit_laps: set[int], final_lap: int
) -> int:
    """Step 3: the first lap whose outcome can differ.

    Comparing pit *laps* alone is not enough: the user can keep the real pit laps and
    change only the compounds, which leaves the symmetric difference empty while every
    stint after the first stop still runs on a different tire. Since real stint
    compounds are unknown (see the compound asymmetry note in simulation-logic.md), any
    hypothetical stop re-models the stint that follows it, so the earliest hypothetical
    stop is always a change even when its lap matches reality.
    """
    changed = set(strategy_laps) ^ actual_pit_laps
    candidates = changed | ({min(strategy_laps)} if strategy_laps else set())
    return min(candidates) if candidates else final_lap + 1


def _monte_carlo(
    *,
    strategy_laps: dict[int, str],
    pace: PaceModel,
    stderr: float,
    num_simulations: int,
    seed: int,
    actual_pit_laps: set[int],
    final_lap: int,
    **shared,
) -> tuple[list[_Run], int]:
    """Step 6 for one strategy: `num_simulations` runs, plus its first changed lap."""
    first_changed_lap = _first_changed_lap(strategy_laps, actual_pit_laps, final_lap)
    rng = random.Random(seed)
    runs = [
        _simulate_once(
            strategy_laps=strategy_laps,
            pace=pace,
            # 500 runs of a confident-but-wrong slope would otherwise cluster tightly
            # around a wrong number. Held at the same floor the point estimate is, so
            # the runs in the low tail can't undo it.
            sampled_degradation=max(
                pace.degradation.floor, rng.gauss(pace.degradation.per_lap, stderr)
            ),
            first_changed_lap=first_changed_lap,
            final_lap=final_lap,
            rng=rng,
            **shared,
        )
        for _ in range(num_simulations)
    ]
    return runs, first_changed_lap


# ---------------------------------------------------------------------------
# Step 6 - Monte Carlo
# ---------------------------------------------------------------------------


def request_seed(request: SimulationRequest) -> int:
    """A 32-bit seed from the request, so the same request always returns the same numbers.

    sha256 rather than `hash()`, which is salted per process. Stops are sorted by lap,
    since their order in the list doesn't change the strategy.
    """
    key = json.dumps(
        [
            request.season,
            request.round,
            request.driver_id,
            sorted([stop.lap, stop.compound_in] for stop in request.strategy),
            request.num_simulations,
        ],
        separators=(",", ":"),
    )
    return int.from_bytes(hashlib.sha256(key.encode()).digest()[:4], "big")


def run_simulation(
    request: SimulationRequest, baseline: RaceBaseline, seed: int | None = None
) -> SimulationResponse:
    """Run `request.num_simulations` iterations and aggregate them.

    Raises `InvalidStrategyError` for anything the caller should see as a 400. The
    caller is responsible for the 404s (race not cached, driver not in the race).
    """
    driver_id = request.driver_id
    validate_strategy(request.strategy, baseline.total_laps)

    # Refuse before doing any work. A wet or drying race produces garbage degradation
    # slopes, and returning a confident number from the generic table would be worse
    # than saying we can't model it.
    if baseline.pace_model is not None and baseline.pace_model.conditions == CONDITIONS_MIXED:
        raise UnsupportedConditionsError(
            f"Season {baseline.season} round {baseline.round} ran in wet or changing "
            "conditions, which the tire model does not support."
        )

    actual_lap_times = baseline.lap_times.get(driver_id, {})
    if not actual_lap_times:
        raise InvalidStrategyError(
            f"No lap-by-lap data cached for {driver_id} in {baseline.season} "
            f"round {baseline.round}, so there is nothing to simulate against."
        )

    # A driver who retired only ran part of the race; simulating past that would be
    # inventing laps. Their delta is null (simulation-logic.md Step 6).
    completed = baseline.laps_completed.get(driver_id, 0)
    final_lap = min(baseline.total_laps, completed) if completed else baseline.total_laps
    final_lap = min(final_lap, max(actual_lap_times))

    strategy_laps = {stop.lap: stop.compound_in for stop in request.strategy}
    actual_pit_laps = baseline.stop_laps(driver_id)
    # Paired control: the driver's real stop laps, all on the model's neutral compound,
    # through the same model. Comparing against it cancels the model's own bias for this
    # driver and race, which comparing against the recorded time does not.
    control_laps = {lap: STARTING_COMPOUND for lap in sorted(actual_pit_laps) if lap <= final_lap}

    pace = _build_pace_model(baseline, driver_id, final_lap)
    rival_times = _rival_cumulative_times(baseline, driver_id, final_lap)

    # Step G/H: how far outside the evidence this strategy asks us to go. One number for
    # the whole strategy, taken from its longest stint, because the resampled slope is
    # a property of the run rather than of a lap.
    hypothetical_max_age = _max_stint_age(sorted(strategy_laps), final_lap)
    stderr = pace.stderr_for(hypothetical_max_age)
    beyond_evidence = hypothetical_max_age > pace.max_race_age

    neutralized = set(baseline.pace_model.neutralized_laps) if baseline.pace_model else set()
    neutral_pace = _neutralized_pace(
        baseline, driver_id, {lap for lap in neutralized if lap <= final_lap}
    )
    neutral_stop_costs = _neutralized_stop_costs(baseline, neutralized)
    pace_noise = _pace_noise(baseline, driver_id, pace, final_lap, neutralized)
    red_flag_field = _red_flag_field(baseline, driver_id, rival_times, final_lap)

    # One seed for both sides (common random numbers), so the control comparison
    # measures the strategy, not two different draws of luck. Identical strategies
    # give an identical distribution and a delta of exactly 0. Derived from the request,
    # so repeating a request repeats its numbers.
    seed = request_seed(request) if seed is None else seed
    shared = dict(
        pace=pace,
        num_simulations=request.num_simulations,
        seed=seed,
        actual_pit_laps=actual_pit_laps,
        final_lap=final_lap,
        actual_lap_times=actual_lap_times,
        rival_times=rival_times,
        baseline=baseline,
        neutral_pace=neutral_pace,
        neutral_stop_costs=neutral_stop_costs,
        pace_noise=pace_noise,
        red_flag_field=red_flag_field,
    )
    runs, first_changed_lap = _monte_carlo(strategy_laps=strategy_laps, stderr=stderr, **shared)
    control_runs, _ = _monte_carlo(
        strategy_laps=control_laps,
        stderr=pace.stderr_for(_max_stint_age(sorted(control_laps), final_lap)),
        **shared,
    )

    times = [run.total_time for run in runs]
    control_times = [run.total_time for run in control_runs]
    control_deciles = quantiles(control_times, n=10, method="inclusive")
    # Run i against control run i: same seed, so the same draws up to the first change.
    paired = [mine - theirs for mine, theirs in zip(times, control_times)]
    paired_deciles = quantiles(paired, n=10, method="inclusive")
    distribution: dict[int, int] = {}
    for run in runs:
        finish = run.positions[-1] if run.positions else _actual_position(baseline, driver_id, final_lap)
        distribution[finish] = distribution.get(finish, 0) + 1

    millis = baseline.finish_time_ms.get(driver_id)
    baseline_time = None if millis is None else millis / 1000.0
    mean_time = fmean(times)
    deciles = quantiles(times, n=10, method="inclusive")

    return SimulationResponse(
        season=baseline.season,
        round=baseline.round,
        driver_id=driver_id,
        baseline_time_seconds=baseline_time,
        simulated=SimulationSummary(
            mean_time_seconds=round(mean_time, 3),
            median_time_seconds=round(median(times), 3),
            p10_time_seconds=round(deciles[0], 3),
            p90_time_seconds=round(deciles[-1], 3),
            neutralized_laps=sorted(neutral_pace),
            stops_under_neutralization=sum(lap in neutral_pace for lap in strategy_laps),
            delta_vs_actual_seconds=(
                None if baseline_time is None else round(mean_time - baseline_time, 3)
            ),
            delta_vs_control_seconds=round(median(times) - median(control_times), 3),
            control=ControlSummary(
                median_time_seconds=round(median(control_times), 3),
                p10_time_seconds=round(control_deciles[0], 3),
                p90_time_seconds=round(control_deciles[-1], 3),
            ),
            paired=PairedSummary(
                median_seconds=round(median(paired), 3),
                p10_seconds=round(paired_deciles[0], 3),
                p90_seconds=round(paired_deciles[-1], 3),
                faster_share=round(sum(d < 0 for d in paired) / len(paired), 4),
            ),
            # Sorted so the JSON object reads front-to-back.
            finish_position_distribution=dict(sorted(distribution.items())),
        ),
        lap_by_lap=_lap_by_lap(
            baseline, driver_id, _median_run(runs), first_changed_lap, final_lap
        ),
        pace_model=PaceModelInfo(
            tier=pace.degradation.tier,
            tier_source=pace.degradation.source,
            source_driver_id=pace.degradation.source_driver_id,
            degradation_per_lap=round(pace.degradation.per_lap, 5),
            degradation_floored=pace.degradation.floored,
            degradation_stderr=round(stderr, 5),
            fuel_effect_per_lap=round(pace.fuel_effect, 5),
            beyond_evidence=beyond_evidence,
            hypothetical_max_tire_age=hypothetical_max_age,
            max_observed_stint_laps=pace.max_race_age,
        ),
    )


def _median_run(runs: list[_Run]) -> _Run:
    """The representative run for the chart - the one with the median total time."""
    return sorted(runs, key=lambda run: run.total_time)[len(runs) // 2]


def _actual_position(baseline: RaceBaseline, driver_id: str, lap: int) -> int:
    positions = baseline.lap_positions.get(driver_id, {})
    return positions.get(lap, 0)


def _lap_by_lap(
    baseline: RaceBaseline,
    driver_id: str,
    run: _Run,
    first_changed_lap: int,
    final_lap: int,
) -> list[LapComparison]:
    """Track position and lap time per lap for both strategies (median run only).

    Laps before the first change are identical by construction, so the hypothetical
    line reuses the recorded position there. Deriving them from cumulative time instead
    would show phantom position swaps on laps where nothing actually changed, because
    the cumulative-time reading and the official classification treat lapped cars
    differently.
    """
    comparisons: list[LapComparison] = []
    for lap in range(1, final_lap + 1):
        actual = _actual_position(baseline, driver_id, lap)
        if lap < first_changed_lap:
            hypothetical = actual
        else:
            index = lap - first_changed_lap
            hypothetical = run.positions[index] if index < len(run.positions) else actual
        actual_time = baseline.lap_times.get(driver_id, {}).get(lap)
        comparisons.append(
            LapComparison(
                lap=lap,
                hypothetical_position=hypothetical,
                actual_position=actual,
                hypothetical_lap_time_seconds=round(run.lap_times[lap - 1], 3),
                actual_lap_time_seconds=None if actual_time is None else round(actual_time, 3),
            )
        )
    return comparisons
