"""Pydantic models mirroring the response shapes in api-contract.md.

Field names are snake_case and values are typed here; the casting from Jolpica's
all-strings camelCase payloads happens in the (not yet written) ingest layer.
"""

import datetime
from typing import Literal

from pydantic import BaseModel, Field

# Valid values for `compound_in`. Kept as a plain tuple rather than a Literal so an
# unknown compound can be rejected with a 400, as the contract specifies, instead of
# FastAPI's default 422 for a type mismatch.
COMPOUNDS = ("soft", "medium", "hard", "intermediate", "wet")

# How a driver's race ended, from the result's status and position text (see
# `repository.finish_status`).
FinishStatus = Literal["classified", "retired", "disqualified", "did_not_start"]
# The race's fitted conditions; null when it has no pace model yet.
Conditions = Literal["dry", "mixed"] | None


class RaceSummary(BaseModel):
    """One entry in GET /api/races."""

    season: int
    round: int
    race_name: str
    circuit_id: str
    circuit_name: str
    date: datetime.date
    conditions: Conditions = None
    # False only for a race fitted as mixed, which POST /api/simulate refuses with a 409.
    # An unfitted race is fitted on its first simulate, so it counts as simulatable.
    simulatable: bool = False


class PitStop(BaseModel):
    """An actual pit stop. Carries no compound — Jolpica doesn't publish tire data."""

    stop: int
    lap: int
    duration_seconds: float


class RaceDriver(BaseModel):
    """One driver's participation in a race, as returned by GET /api/races/{season}/{round}."""

    driver_id: str
    # Nullable: older seasons have no Driver.code.
    driver_code: str | None
    driver_name: str
    constructor_id: str
    constructor_name: str
    grid: int
    actual_pit_stops: list[PitStop]
    actual_finish_position: int
    actual_position_text: str
    actual_status: str
    finish_status: FinishStatus
    actual_laps_completed: int
    # null for any driver with no Time object upstream (retirements).
    actual_finish_time_seconds: float | None


class RaceDetail(RaceSummary):
    """GET /api/races/{season}/{round}."""

    # Derived from the winner's lap count — Jolpica has no total_laps field.
    total_laps: int
    drivers: list[RaceDriver]
    # SC/VSC laps detected by the race's pace model; [] until the race has been fitted.
    neutralized_laps: list[int] = Field(default_factory=list)
    # Laps that held a red-flag stoppage; [] for most races.
    red_flag_laps: list[int] = Field(default_factory=list)
    # The lap before each red flag, which is where Jolpica books the field's tyre change.
    # A stop on a free-change lap or a red-flag lap costs nothing.
    free_change_laps: list[int] = Field(default_factory=list)


class DriverLap(BaseModel):
    """One recorded lap, as returned by GET /api/races/{season}/{round}/drivers/{driver_id}/laps."""

    lap: int
    # Both nullable: upstream occasionally records a lap with no position or no time.
    position: int | None
    lap_time_seconds: float | None


class StrategyStop(BaseModel):
    """A hypothetical pit stop. `compound_in` is user input only."""

    lap: int
    compound_in: str


class SimulationRequest(BaseModel):
    """POST /api/simulate request body."""

    season: int
    round: int
    driver_id: str
    # At most simulation.MAX_STOPS, checked there so too many is a 400 like other bad strategies.
    strategy: list[StrategyStop]
    num_simulations: int = Field(500, ge=1, le=1000)


class ControlSummary(BaseModel):
    """The driver's real stop laps, all on medium, simulated with the same settings."""

    median_time_seconds: float
    p10_time_seconds: float
    p90_time_seconds: float


class PairedSummary(BaseModel):
    """Run i of the strategy minus run i of the control, over all runs."""

    median_seconds: float
    p10_seconds: float
    p90_seconds: float
    # Share of runs where the strategy's total time was strictly lower / strictly higher
    # (0..1). The rest are exact ties.
    faster_share: float
    slower_share: float


class SimulationSummary(BaseModel):
    mean_time_seconds: float
    median_time_seconds: float
    # 10th / 90th percentile of total race time across the runs.
    p10_time_seconds: float
    p90_time_seconds: float
    # Real SC/VSC laps of this race replayed in every run (Step 5), and how many of the
    # submitted stops fall on one and so are priced at this race's under-SC stop cost.
    neutralized_laps: list[int]
    stops_under_neutralization: int
    # null when the driver has no baseline race time (retirement).
    delta_vs_actual_seconds: float | None
    # Median minus control median. The model's own bias cancels between two model runs,
    # so this is the number that measures the strategy change.
    delta_vs_control_seconds: float
    control: ControlSummary
    paired: PairedSummary
    # Finish position -> how many of the num_simulations runs ended there.
    # Serializes with string keys, e.g. {"1": 412}.
    finish_position_distribution: dict[int, int]


class LapComparison(BaseModel):
    lap: int
    hypothetical_position: int
    actual_position: int
    # Median run's lap time (pit penalty included) and the recorded one.
    hypothetical_lap_time_seconds: float | None
    actual_lap_time_seconds: float | None


class PaceModelInfo(BaseModel):
    """Where the degradation number came from, so the frontend can caveat honestly.

    A tier-1 answer (measured from this driver in this race) and a tier-4 one (the
    generic compound table) are the same shape and deserve very different confidence.
    """

    # 1 driver, 2 team-mate, 3 field median, 4 generic compound table.
    tier: int
    tier_source: str
    # Whose laps the number was measured from — the driver themselves at tier 1, their
    # team-mate at tier 2, null at tiers 3 and 4.
    source_driver_id: str | None
    # Medium-equivalent falloff. The compound multiplier is applied on top of this.
    degradation_per_lap: float
    # True when the fitted slope came in under the physical floor and the floor is what
    # `degradation_per_lap` reports. The number is then a lower bound on how much this
    # car wore its tires, not a measurement of it, and the UI should say so.
    degradation_floored: bool = False
    # Widened outside the observed stint-length envelope; feeds the Monte Carlo spread.
    degradation_stderr: float
    fuel_effect_per_lap: float
    # True when the hypothetical strategy asks for a longer stint than anyone ran in
    # this race, so the numbers are an extrapolation and the chart should say so.
    beyond_evidence: bool
    hypothetical_max_tire_age: int
    # A_race: the longest tire age any driver reached in this race.
    max_observed_stint_laps: int


class UnsupportedConditionsResponse(BaseModel):
    """409 body when a race can't be simulated at all. Documented in api-contract.md."""

    code: str = "unsupported_conditions"
    message: str
    season: int
    round: int
    conditions: str


class SimulationResponse(BaseModel):
    """POST /api/simulate response."""

    season: int
    round: int
    driver_id: str
    finish_status: FinishStatus
    baseline_time_seconds: float | None
    simulated: SimulationSummary
    # Median run only, not all iterations — this feeds the Compare view chart.
    lap_by_lap: list[LapComparison] = Field(default_factory=list)
    pace_model: PaceModelInfo
