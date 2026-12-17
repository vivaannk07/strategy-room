/**
 * Domain helpers for the landing story: compounds, formatting, and the shapes the scenes
 * derive from API responses. No data lives here — everything comes from `src/lib/api.js`.
 *
 * Jolpica publishes no tire data, so nothing on the *actual* side carries a compound —
 * not the stops, not the stints, not the opening tyre. Compound is user input and lives
 * only on the hypothetical strategy (`compound_in`).
 */

/** Iterations per `POST /api/simulate` — the documented working point. */
export const MONTE_CARLO_RUNS = 500

/**
 * The three compounds the user can pick for a hypothetical stint.
 *
 * Mirrors `COMPOUND_MODEL` in `backend/app/simulation.py`: `ratio` is the compound's
 * multiplier on the measured degradation (soft ×1.6, medium ×1.0, hard ×0.6) and
 * `freshOffset` its fresh-tire pace offset in seconds per lap. The backend also accepts
 * intermediate and wet, but a wet race is refused outright, so they aren't offered.
 */
export const COMPOUNDS = [
  {
    id: 'soft',
    label: 'Soft',
    ratio: 1.6,
    freshOffset: -0.3,
    color: '#ef4444',
    dot: 'bg-red-500',
    chip: 'border-red-500 bg-red-500/10 text-red-300',
  },
  {
    id: 'medium',
    label: 'Medium',
    ratio: 1.0,
    freshOffset: 0,
    color: '#fbbf24',
    dot: 'bg-amber-400',
    chip: 'border-amber-400 bg-amber-400/10 text-amber-200',
  },
  {
    id: 'hard',
    label: 'Hard',
    ratio: 0.6,
    freshOffset: 0.4,
    color: '#e5e5e5',
    dot: 'bg-neutral-300',
    chip: 'border-neutral-300 bg-neutral-300/10 text-neutral-100',
  },
]

/**
 * Medium-equivalent seconds lost per lap of tire age in the backend's generic table
 * (tier 4). Scene 4 draws with it until a simulation returns the measured number.
 */
export const GENERIC_DEGRADATION_PER_LAP = 0.05

/** What scene 3's compound picker starts on. A UI default, not a fact about the race. */
export const DEFAULT_HYPOTHETICAL_COMPOUND = 'medium'

/**
 * The compound sent for the driver's later real stops, which the user doesn't move. The
 * API needs one per stop and the real one is unknowable, so they take medium — the same
 * neutral assumption the backend makes for every opening stint.
 */
export const KEPT_STOP_COMPOUND = 'medium'

/** The earliest lap a stop can be placed on. `POST /api/simulate` accepts 1…total_laps. */
export const MIN_PIT_LAP = 1

/**
 * What to tell the user when `POST /api/simulate` fails. A 409 `unsupported_conditions`
 * is about the race, not the user's call, so it says so and points at a different race
 * rather than blaming the pit laps.
 */
export function simulationErrorMessage(error, nextStep = 'Pick a different race in scene 1.') {
  return error.code === 'unsupported_conditions'
    ? `This race ran in wet or mixed conditions, which the tyre model can't simulate. ${nextStep}`
    : error.message
}

/**
 * Background tint per compound, in the broadcast colours. Wider than `COMPOUNDS` on
 * purpose: the backend accepts intermediate and wet, so a tint exists for them even
 * though the picker doesn't offer them.
 */
export const COMPOUND_TINTS = {
  soft: '#E10600',
  medium: '#FFD200',
  hard: '#F0F0F0',
  intermediate: '#43B02A',
  wet: '#0067AD',
}

/** Tint for "no compound to show" — also what any unknown compound gets. */
export const NEUTRAL_TINT = '#FFFFFF'

/**
 * Scene 5's tint when the simulated call beats the real one, and when it doesn't. The
 * losing grey is a darker slate so it can't be mistaken for scene 2's neutral grey
 * (`ACTUAL_COLOR`, #a3a3a3).
 */
export const WIN_TINT = '#A855F7'
export const NO_WIN_TINT = '#64748B'

/** Tint for a compound id. Anything missing or unrecognised gets `NEUTRAL_TINT`. */
export function compoundTint(id) {
  return typeof id === 'string' && Object.hasOwn(COMPOUND_TINTS, id)
    ? COMPOUND_TINTS[id]
    : NEUTRAL_TINT
}

/** The finish position the most runs ended in, with its share of the runs. */
export function likeliestFinish(distribution) {
  const entries = Object.entries(distribution ?? {})
  const total = entries.reduce((sum, [, count]) => sum + count, 0)
  const [position, count] = entries.reduce(
    (best, entry) => (entry[1] > best[1] ? entry : best),
    ['0', 0],
  )
  return { position: Number(position), share: total ? count / total : 0 }
}

/**
 * The median finish position and the band 80% of runs finish inside (nearest-rank P10 and
 * P90 of the run positions), plus the share of runs that finished on the median position
 * itself. A two-cluster distribution's most common position can sit far from where the
 * middle run finished; the median can't. Null with no runs.
 */
export function finishSpread(distribution) {
  const rows = Object.entries(distribution ?? {})
    .map(([position, count]) => [Number(position), count])
    .sort((a, b) => a[0] - b[0])
  const total = rows.reduce((sum, [, count]) => sum + count, 0)
  if (!total) return null
  const at = (q) => {
    const rank = Math.max(1, Math.ceil(q * total))
    let seen = 0
    return rows.find(([, count]) => (seen += count) >= rank)[0]
  }
  const median = at(0.5)
  const share = rows.find(([position]) => position === median)[1] / total
  return { median, low: at(0.1), high: at(0.9), share }
}

/** `P3–P8`, or `P4` when the band is one position. */
export function finishRangeLabel({ low, high }) {
  return low === high ? `P${low}` : `P${low}–P${high}`
}

/**
 * How a driver's (or a simulate result's) race ended: `classified` | `retired` |
 * `disqualified` | `did_not_start`. An API without the field reads as classified.
 */
export function finishStatus(driverOrResult) {
  return driverOrResult?.finish_status ?? 'classified'
}

/** `retired on lap 15` / `was disqualified after lap 57`, for sentences. */
export function outPhrase(status, lap) {
  return status === 'disqualified' ? `was disqualified after lap ${lap}` : `retired on lap ${lap}`
}

/**
 * True when a race can't be simulated: the API marks it `simulatable: false` or
 * `conditions: 'mixed'`. Missing fields read as dry and simulatable.
 */
export function raceIsWet(race) {
  return race?.simulatable === false || race?.conditions === 'mixed'
}

/**
 * Whether a `POST /api/simulate` result beats the real race, judged the way scene 5's
 * headline reads it: on time (to the tenth it displays) when the driver has a race time,
 * otherwise on the likeliest finish against the real classified position. A driver with
 * no classified position can't be beaten on position, so that's a no.
 */
export function simulationBeatsActual(result, driver) {
  const delta = result?.simulated?.delta_vs_actual_seconds
  if (delta != null) return Number(delta.toFixed(1)) < 0

  const actual = Number(driver?.actual_position_text)
  const { position } = likeliestFinish(result?.simulated?.finish_position_distribution)
  return Number.isInteger(actual) && position > 0 && position < actual
}

/** Compound lookup that never returns undefined — falls back to medium. */
export function compoundById(id) {
  return COMPOUNDS.find((compound) => compound.id === id) ?? COMPOUNDS[1]
}

/** Seconds → `1:24.3`, the way a timing screen shows a lap. */
export function formatLapTime(seconds, decimals = 1) {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds - minutes * 60
  return `${minutes}:${rest.toFixed(decimals).padStart(decimals + 3, '0')}`
}

/** Seconds → `1:24:40.7`, the way a classification shows a race time. */
export function formatRaceTime(seconds) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds - hours * 3600) / 60)
  const rest = seconds - hours * 3600 - minutes * 60
  return `${hours}:${String(minutes).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`
}

/** `3 stops`, `1 stop`, `No stops`. */
export function formatStopCount(count) {
  if (count === 0) return 'No stops'
  return `${count} stop${count === 1 ? '' : 's'}`
}

/**
 * The last lap this driver actually ran. A retirement ends the race early for them, and
 * the simulation stops there too — nothing past it is modeled.
 */
export function driverLastLap(driver, totalLaps) {
  // `??`, not `||`: a car that never completed a lap has a last lap of 0, not the whole race.
  // A disqualified car can come back with 0 laps despite running them all (Bahrain 2025:
  // Hülkenberg, 57 laps recorded), so its 0 means unknown.
  const completed = isZeroLapDsq(driver) ? null : driver.actual_laps_completed
  return Math.min(totalLaps, completed ?? totalLaps)
}

const isZeroLapDsq = (driver) => driver.actual_position_text === 'D' && !driver.actual_laps_completed

/**
 * Why this driver has nothing to simulate, or null when they do. Lap 1 is never a pace
 * lap, so a car out on lap 0 or 1 leaves the tyre model nothing to fit (the API 400s);
 * neither does a car with no recorded laps. `laps` is the driver's laps once loaded.
 */
export function noLapDataReason(driver, laps) {
  const empty = Array.isArray(laps) && laps.length === 0
  if (finishStatus(driver) === 'did_not_start') return 'Did not start'
  // A DSQ's lap count isn't trustworthy (see driverLastLap): only its laps can say.
  if (isZeroLapDsq(driver)) return empty ? 'No lap data recorded' : null
  const completed = driver.actual_laps_completed
  if (completed === 0) {
    return /did not start|withdrew/i.test(driver.actual_status ?? '')
      ? 'Did not start'
      : 'Out before completing a lap'
  }
  if (completed === 1) return 'Out on lap 1, before any lap the tyre model can use'
  if (empty) return 'No lap data recorded'
  return null
}

/**
 * Plain-language text for an API error response. The backend's details name drivers by
 * id and races by round number, which reads like a log line, so the known ones are
 * rewritten and the rest fall back to a sentence per status.
 */
export function apiErrorMessage(status, detail) {
  const text = typeof detail === 'string' ? detail : ''
  if (/no lap-by-lap data/i.test(text)) {
    return "There's no lap data for this driver in this race, so there's nothing to simulate."
  }
  if (/no usable green-flag laps/i.test(text)) {
    return "This driver has no racing laps the tyre model can use, so there's nothing to simulate."
  }
  if (/did not take part/i.test(text)) return "That driver didn't take part in this race."
  if (status === 404) return "This race isn't available yet. Pick another one."
  if (status === 400) {
    return text ? `The simulator couldn't use that strategy: ${text}` : "The simulator couldn't use that strategy."
  }
  if (status >= 500) return `The server ran into a problem (${status}). Try again in a moment.`
  return `The server couldn't handle that request (${status}).`
}

/**
 * Turns a list of stops into the stints they imply.
 *
 * A stop on lap L is served during lap L, so L is the last lap of the outgoing stint
 * and the new tyre runs from L + 1.
 *
 * `compound` is only ever taken from a stop's `compound_in`, so it is `undefined` for the
 * opening stint (nobody publishes the starting tyre) and throughout an actual strategy
 * (whose stops carry no compound at all). Renderers must treat it as optional.
 */
export function buildStints(stops, lastLap) {
  const sorted = [...stops].sort((a, b) => a.lap - b.lap)
  const stints = []
  let startLap = 1
  // Left undefined on purpose: the tyre the car started the race on is not knowable.
  let compound

  for (const stop of sorted) {
    stints.push({ compound, startLap, endLap: stop.lap, pitsAfter: stop })
    startLap = stop.lap + 1
    compound = stop.compound_in
  }
  stints.push({ compound, startLap, endLap: lastLap, pitsAfter: null })

  return stints
    .map((stint) => ({ ...stint, laps: stint.endLap - stint.startLap + 1 }))
    .filter((stint) => stint.laps > 0)
}

/**
 * The laps the user's stop can go on for this driver: from `MIN_PIT_LAP` up to one lap
 * short of their second real stop, so the stops can't cross — a range that can't produce
 * an invalid strategy needs no validation message. With no second stop, up to one lap
 * short of the driver's last lap, so the new tyre always gets at least one lap.
 *
 * `max < min` means there's no room to place a stop at all (a lap-1 retirement).
 */
export function pitLapRange(driver, totalLaps) {
  const nextStop = driver.actual_pit_stops[1]
  const max = (nextStop?.lap ?? driverLastLap(driver, totalLaps)) - 1
  return { min: MIN_PIT_LAP, max }
}

/**
 * Where scene 3's slider starts for a newly picked driver: on the stop they actually
 * made, so the user is moving a real decision. A driver who never stopped has no decision
 * to start from, so the slider starts mid-range instead.
 */
export function initialPitLap(driver, totalLaps) {
  const { min, max } = pitLapRange(driver, totalLaps)
  const firstStop = driver.actual_pit_stops[0]?.lap
  const lap = firstStop ?? Math.round((min + max) / 2)
  return Math.min(Math.max(lap, min), Math.max(min, max))
}

/**
 * The `strategy` body for `POST /api/simulate`: the user's stop in place of the driver's
 * first real one, then every later real stop kept on its real lap.
 */
export function buildHypotheticalStrategy(driver, pitCall) {
  return [
    { lap: pitCall.lap, compound_in: pitCall.compound },
    ...driver.actual_pit_stops
      .slice(1)
      .map((stop) => ({ lap: stop.lap, compound_in: KEPT_STOP_COMPOUND })),
  ]
}

/**
 * Recorded laps → the rows scene 2's chart plots.
 *
 * `pace_seconds` is null on a stop's in-lap and out-lap. The ~20s of pit-lane loss is
 * split across those two, and plotting them would compress every other lap in the race
 * into a flat line; the stops are drawn as markers instead. `tire_age` counts laps since
 * the last stop — knowable from the stop laps, unlike the compound.
 */
export function buildPaceSeries(laps, pitStops, redFlagLaps = []) {
  const stopLaps = pitStops.map((stop) => stop.lap).sort((a, b) => a - b)
  const pitAffected = new Set(stopLaps.flatMap((lap) => [lap, lap + 1]))
  const stoppage = stoppageLaps(laps, (row) => row.lap_time_seconds, redFlagLaps)

  return laps.map((row) => {
    const lastStop = stopLaps.findLast((lap) => lap < row.lap)
    const isPitLap = pitAffected.has(row.lap)
    const redFlag = stoppage.has(row.lap)

    return {
      lap: row.lap,
      tire_age: row.lap - (lastStop ?? 0) - 1,
      is_pit_lap: isPitLap,
      red_flag: redFlag,
      // The stoppage lap is 20-40 minutes long: never plotted, nor shown as a lap time.
      lap_time_seconds: redFlag ? null : row.lap_time_seconds,
      pace_seconds: isPitLap || redFlag ? null : row.lap_time_seconds,
    }
  })
}

/**
 * Adds the "your call" line to `buildPaceSeries` rows: `call_lap_time_seconds` is the
 * median run's lap from `lap_by_lap`, `call_seconds` the same with the user's own in- and
 * out-laps left as gaps, as the actual line does with the real ones.
 */
export function addCallSeries(rows, lapByLap, stopLaps, redFlagLaps = []) {
  const pitAffected = new Set(stopLaps.flatMap((lap) => [lap, lap + 1]))
  const byLap = new Map(lapByLap.map((row) => [row.lap, row.hypothetical_lap_time_seconds]))
  const stoppage = stoppageLaps(lapByLap, (row) => row.hypothetical_lap_time_seconds, redFlagLaps)
  return rows.map((row) => {
    if (stoppage.has(row.lap)) return { ...row, call_lap_time_seconds: null, call_seconds: null }
    const time = byLap.get(row.lap) ?? null
    return { ...row, call_lap_time_seconds: time, call_seconds: pitAffected.has(row.lap) ? null : time }
  })
}

/** Quickest recorded lap, or null when the driver has no timed laps. */
export function fastestLap(laps) {
  return laps.reduce(
    (best, lap) =>
      lap.lap_time_seconds != null &&
      (best == null || lap.lap_time_seconds < best.lap_time_seconds)
        ? lap
        : best,
    null,
  )
}

/**
 * Scene 4's degradation fan: seconds lost against tire age, per compound, for a given
 * medium-equivalent falloff — the same `ratio` / `freshOffset` the backend applies.
 */
export function buildDegradationSeries(degradationPerLap, maxAge) {
  return COMPOUNDS.map((compound) => ({
    compound,
    points: Array.from({ length: maxAge + 1 }, (_, age) => ({
      age,
      delta: compound.freshOffset + degradationPerLap * compound.ratio * age,
    })),
  }))
}

// ---------------------------------------------------------------------------
// Pit Wall — multi-stop strategy and the timing tower
// ---------------------------------------------------------------------------

/** Team colour per Jolpica `constructor_id`, from design/pit-wall/DESIGN-SPEC.md. */
export const TEAM_COLORS = {
  ferrari: '#E8002D',
  mclaren: '#FF8000',
  red_bull: '#3671C6',
  mercedes: '#27F4D2',
  aston_martin: '#229971',
  alpine: '#FF87BC',
  williams: '#64C4FF',
  rb: '#6692FF',
  sauber: '#52E252',
  haas: '#B6BABD',
}

/** Team colour for a `constructor_id`; any team not in the list gets neutral grey. */
export function teamColor(constructorId) {
  return TEAM_COLORS[constructorId] ?? '#6B6F78'
}

/**
 * The Pit Wall's editable strategy, seeded from the driver's real stops so the user starts
 * by moving real decisions. Compounds start on the picker default — the real ones are
 * unknowable. A stop at or past the driver's last lap (an in-lap retirement) is dropped:
 * there would be no lap left to run the new tyre on.
 */
export function initialStops(driver, race) {
  const lastLap = driverLastLap(driver, race.total_laps)
  const own = driver.actual_pit_stops
    .filter((stop) => stop.lap < lastLap && !isRedFlagChange(stop, race))
    .map((stop) => ({ lap: stop.lap, compound: DEFAULT_HYPOTHETICAL_COMPOUND }))
  // A driver still running at the flag (who completed the flag lap) gets the change.
  const free = (race.free_change_laps ?? [])
    .filter((lap) => lap < lastLap)
    .map((lap) => ({ lap, compound: DEFAULT_HYPOTHETICAL_COMPOUND, free: true }))
  return [...own, ...free].sort((a, b) => a.lap - b.lap)
}

/** The driver's real stops that are their own, without the red-flag tyre change. */
export function ownActualStops(driver, race) {
  return driver.actual_pit_stops.filter((stop) => !isRedFlagChange(stop, race))
}

/**
 * Whether a real stop is the field's red-flag tyre change rather than one of the driver's
 * own. Jolpica books it on the lap before the flag (or on the flag lap itself). A car a
 * lap down gets it two laps before the flag with no time, and sometimes a second entry on
 * the next lap (Mexico City 2026: Lawson 0.0s on 44 and 45, Sainz 0.0s on 44 and 58.6s on
 * 45). All of them are the one change.
 */
export function isRedFlagChange(stop, race) {
  return (race.red_flag_laps ?? []).some(
    (flag) =>
      stop.lap === flag ||
      stop.lap === flag - 1 ||
      (stop.lap === flag - 2 && !stop.duration_seconds),
  )
}

/**
 * The laps holding a red-flag stoppage in one car's times. A car a lap down takes it on
 * its own lap before the flag lap (Mexico City 2026: Lawson's lap 45, Verstappen's 46),
 * so it's the longer of the two, provided it's over 3× the car's median lap, the same
 * ratio the backend detects flags with. A car that stopped at the lap before has neither.
 */
export function stoppageLaps(rows, timeOf, redFlagLaps) {
  const byLap = new Map(rows.map((row) => [row.lap, timeOf(row) ?? 0]))
  const times = [...byLap.values()].filter((time) => time > 0).sort((a, b) => a - b)
  const limit = 3 * (times[Math.floor(times.length / 2)] ?? Infinity)
  const laps = new Set()
  for (const flag of redFlagLaps) {
    const lap = (byLap.get(flag - 1) ?? 0) > (byLap.get(flag) ?? 0) ? flag - 1 : flag
    if (byLap.get(lap) > limit) laps.add(lap)
  }
  return laps
}

/**
 * The laps stop `index` can move between without crossing a neighbour: one past the
 * previous stop, one short of the next, and never on the last lap — the new tyre needs
 * at least one lap. A stop can't follow the red-flag change onto the flag lap either:
 * a stop there is that same free change.
 */
export function stopLapBounds(stops, index, lastLap) {
  const previous = stops[index - 1]
  return {
    min: (previous?.lap ?? 0) + (previous?.free ? 2 : 1),
    max: (stops[index + 1]?.lap ?? lastLap) - 1,
  }
}

/**
 * `stops` with one more stop, in the middle of the widest free gap so it lands somewhere
 * sensible; `null` when every lap that could hold a stop already does.
 */
export function addStop(stops, lastLap) {
  // The red-flag change also holds the flag lap after it (see `stopLapBounds`).
  const edges = [0, ...stops.flatMap((stop) => (stop.free ? [stop.lap, stop.lap + 1] : [stop.lap])), lastLap]
  let best = null
  for (let i = 1; i < edges.length; i++) {
    const room = edges[i] - edges[i - 1] - 1
    if (room > 0 && (best == null || room > best.room)) {
      best = { room, from: edges[i - 1], to: edges[i] }
    }
  }
  if (!best) return null

  const lap = Math.floor((best.from + best.to) / 2)
  return [...stops, { lap, compound: DEFAULT_HYPOTHETICAL_COMPOUND }].sort(
    (a, b) => a.lap - b.lap,
  )
}

/** The `strategy` body for `POST /api/simulate`. */
export function toStrategy(stops) {
  return stops.map((stop) => ({ lap: stop.lap, compound_in: stop.compound }))
}

/** How a stop compares with the real stop in the same slot. */
export function stopDeltaLabel(stop, actualStop) {
  if (!actualStop) return 'New stop'
  const diff = stop.lap - actualStop.lap
  if (diff === 0) return 'Same lap as actual'
  const laps = `${Math.abs(diff)} lap${Math.abs(diff) === 1 ? '' : 's'}`
  return `${laps} ${diff < 0 ? 'earlier' : 'later'} than actual (L${actualStop.lap})`
}

// Jolpica statuses for a car still running at the flag. Anything else — "Retired",
// "Accident", "Engine"… — ended the race early, even when it was still classified.
const RUNNING_AT_FLAG = /^(Finished|Lapped|\+\d+ Laps?)$/

/** Seconds → `+2.366` under a minute, `+1:33.222` over. */
function formatGap(seconds) {
  if (seconds < 60) return `+${seconds.toFixed(3)}`
  const minutes = Math.floor(seconds / 60)
  return `+${minutes}:${(seconds - minutes * 60).toFixed(3).padStart(6, '0')}`
}

/**
 * The timing tower's right-hand column: the winner's race time, everyone else's gap to
 * it, `+N LAP(S)` for a lapped car, `DNF L{n}` for a retirement and `DSQ` for a
 * disqualification. `out` marks the last two, which the tower draws in red.
 *
 * A retirement never gets a time gap, even a classified one with a recorded time — that
 * time covers fewer laps and isn't comparable. Nor does a car with no time at all.
 */
export function towerGap(driver, winner, totalLaps) {
  if (driver.actual_position_text === 'D') return { text: 'DSQ', out: true }
  if (driver.actual_laps_completed === 0 && /did not start/i.test(driver.actual_status ?? '')) {
    return { text: 'DNS', out: true }
  }

  const time = driver.actual_finish_time_seconds
  const lapsDown = totalLaps - driver.actual_laps_completed
  if (!RUNNING_AT_FLAG.test(driver.actual_status) || (lapsDown <= 0 && time == null)) {
    return { text: `DNF L${driver.actual_laps_completed}`, out: true }
  }
  if (lapsDown > 0) return { text: `+${lapsDown} LAP${lapsDown === 1 ? '' : 'S'}`, out: false }

  const winnerTime = winner?.actual_finish_time_seconds
  if (driver === winner || winnerTime == null) return { text: formatRaceTime(time), out: false }
  return { text: formatGap(time - winnerTime), out: false }
}

// ---------------------------------------------------------------------------
// Pit Wall — reading a POST /api/simulate result
// ---------------------------------------------------------------------------

/**
 * Verdict cut-offs on `winShare` — the share of runs where the strategy beat the model's
 * replay of the real stops, run for run, a tie counting half. These are judgment
 * calls about how lopsided a split has to be before it's worth a word, not statistical
 * thresholds. Each band includes its lower bound: exactly 0.80 is CLEARLY FASTER,
 * exactly 0.40 a TOSS-UP, exactly 0.20 LEANS SLOWER.
 */
export const CLEARLY_FASTER_SHARE = 0.8
export const LEANS_FASTER_SHARE = 0.6
export const TOSS_UP_SHARE = 0.4
export const LEANS_SLOWER_SHARE = 0.2

/** How close P10 and P90 must sit to the replay, either way, for a 0.0s median to be a near tie. */
export const NEAR_TIE_SECONDS = 0.5

/** True when every run matched the replay: the real stops, or a change that cost nothing. */
function sameAsReplay(paired) {
  return paired.faster_share === 0 && paired.slower_share === 0
}

/**
 * Share of runs won against the replay, a tie counting half: 0.5 when every run ties,
 * `faster_share` when none do. Counting ties as losses gave a mostly tied result a SLOWER
 * verdict (Hadjar, Mexico City 2026, first stop L7 → L8 under the safety car: 0.0s,
 * faster in 14%). Rounded to the API's 4 dp so float noise can't cross a band edge.
 */
export function winShare(paired) {
  const ties = 1 - paired.faster_share - paired.slower_share
  return Math.round((paired.faster_share + ties / 2) * 1e4) / 1e4
}

/**
 * True when the median shows as 0.0s and P10 and P90 both show within NEAR_TIE_SECONDS
 * (rounded to the tenth, as formatDelta prints them): the gaps are too small to call
 * either way, whatever the split of wins and losses.
 */
function nearTie(paired) {
  const tenths = (seconds) => Math.abs(Math.round(seconds * 10))
  return (
    tenths(paired.median_seconds) === 0 &&
    tenths(paired.p10_seconds) <= NEAR_TIE_SECONDS * 10 &&
    tenths(paired.p90_seconds) <= NEAR_TIE_SECONDS * 10
  )
}

/**
 * The verdict on a result, from `simulated.paired`. `tone` is `faster` | `leans-faster` |
 * `even` | `leans-slower` | `slower`; `same` marks the identical-to-replay case. A near
 * tie is a TOSS-UP whatever its share.
 */
export function simVerdict(result) {
  const paired = result.simulated.paired
  if (sameAsReplay(paired)) return { label: 'SAME AS THE REPLAY', tone: 'even', same: true }
  if (nearTie(paired)) return { label: 'TOSS-UP', tone: 'even', same: false }
  const share = winShare(paired)
  if (share >= CLEARLY_FASTER_SHARE) return { label: 'CLEARLY FASTER', tone: 'faster', same: false }
  if (share >= LEANS_FASTER_SHARE) return { label: 'LEANS FASTER', tone: 'leans-faster', same: false }
  if (share >= TOSS_UP_SHARE) return { label: 'TOSS-UP', tone: 'even', same: false }
  if (share >= LEANS_SLOWER_SHARE) return { label: 'LEANS SLOWER', tone: 'leans-slower', same: false }
  return { label: 'CLEARLY SLOWER', tone: 'slower', same: false }
}

/**
 * The line under the headline: how often it won and lost (the rest tied), and the P10/P90
 * of the per-run gap. A near tie says how close instead, which is why it's a TOSS-UP.
 */
export function verdictLine(result) {
  const paired = result.simulated.paired
  if (sameAsReplay(paired)) return 'Identical to the replay in every run'
  const spread = `P10 ${formatDelta(paired.p10_seconds)} · P90 ${formatDelta(paired.p90_seconds)}`
  if (nearTie(paired)) return `Within ±${NEAR_TIE_SECONDS}s of the replay in 80% of runs · ${spread}`
  return `Faster in ${percent(paired.faster_share)}, slower in ${percent(paired.slower_share)} of runs · ${spread}`
}

/** Seconds → `−3.4s` / `+1.2s` to the tenth, with a real minus sign; `0.0s` when it rounds away. */
export function formatDelta(seconds) {
  const tenths = Math.round(seconds * 10) / 10
  if (tenths === 0) return '0.0s'
  return `${tenths < 0 ? '−' : '+'}${Math.abs(tenths).toFixed(1)}s`
}

/**
 * Finish-position distribution as bar rows: the `limit` most common positions, in
 * position order, each with its share of all runs. `marked` is the position the headline
 * names (the median finish, or the likeliest for a retiree); its row is always kept, so
 * the bars and the Finish tile always agree.
 */
export function finishRows(distribution, limit = 6, marked = likeliestFinish(distribution).position) {
  const rows = Object.entries(distribution ?? {}).map(([position, count]) => ({
    position: Number(position),
    count,
  }))
  const total = rows.reduce((sum, row) => sum + row.count, 0)
  const top = rows.sort((a, b) => b.count - a.count || a.position - b.position).slice(0, limit)
  const markedRow = rows.find((row) => row.position === marked)
  if (markedRow && !top.includes(markedRow)) top[top.length - 1] = markedRow
  return top
    .sort((a, b) => a.position - b.position)
    .map((row) => ({
      ...row,
      share: total ? row.count / total : 0,
      marked: row.position === marked,
    }))
}

// ---------------------------------------------------------------------------
// Pit Wall — timing grid and race control, from data the API already returns
// ---------------------------------------------------------------------------

/**
 * One cell per recorded lap for the timing grid. `kind` is:
 *   - `red`      the red-flag stoppage lap (see `stoppageLaps`)
 *   - `neutral`  lap 1, a stop's in-lap or out-lap, or a lap with no time
 *   - `fastest`  the driver's quickest remaining lap
 *   - `pb`       quicker than every earlier non-neutral lap — a personal best at that point
 *   - `slower`   everything else
 * The first clean lap is a personal best by definition: there's nothing earlier to beat.
 */
export function timingGridCells(laps, pitStops, redFlagLaps = []) {
  const pitAffected = new Set(pitStops.flatMap((stop) => [stop.lap, stop.lap + 1]))
  const stoppage = stoppageLaps(laps, (row) => row.lap_time_seconds, redFlagLaps)
  const neutral = (row) =>
    row.lap === 1 || pitAffected.has(row.lap) || stoppage.has(row.lap) || row.lap_time_seconds == null
  const fastest = fastestLap(laps.filter((row) => !neutral(row)))

  let best = Infinity
  return laps.map((row) => {
    const cell = { lap: row.lap, time: row.lap_time_seconds }
    if (stoppage.has(row.lap)) return { ...cell, kind: 'red' }
    if (neutral(row)) return { ...cell, kind: 'neutral' }
    const isPb = row.lap_time_seconds < best
    best = Math.min(best, row.lap_time_seconds)
    if (row.lap === fastest?.lap) return { ...cell, kind: 'fastest' }
    return { ...cell, kind: isPb ? 'pb' : 'slower' }
  })
}

/** Consecutive laps grouped as `[from, to]` pairs, in order. */
function lapRangePairs(laps) {
  const ranges = []
  for (const lap of [...new Set(laps)].sort((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last && lap === last[1] + 1) last[1] = lap
    else ranges.push([lap, lap])
  }
  return ranges
}

const rangeLabel = ([from, to]) => (from === to ? `L${from}` : `L${from}–${to}`)

/** `[17, 18, 57, 58]` → `['L17–18', 'L57–58']`; a lone lap stays `L40`. */
export function lapRanges(laps) {
  return lapRangePairs(laps).map(rangeLabel)
}

/**
 * The race's neutralised laps: from race detail, so they show before any run. Race detail
 * returns `[]` until the race's pace model is fitted on its first simulate, so a result for
 * this race fills in until race detail is fetched again.
 */
export function raceNeutralisedLaps(race, result) {
  if (race.neutralized_laps?.length) return race.neutralized_laps
  return result?.simulated.neutralized_laps ?? []
}

/** The race-control chip: red flags first, then neutralised laps, or CLEAR. */
export function neutralisedStatus(laps, redFlagLaps = []) {
  const neutralised = laps.length ? `NEUTRALISED ${lapRanges(laps).join(' · ')}` : null
  if (redFlagLaps.length) {
    const red = `RED FLAG ${lapRanges(redFlagLaps).join(' · ')}`
    return { text: neutralised ? `${red} · ${neutralised}` : red, tone: 'red' }
  }
  if (neutralised) return { text: neutralised, tone: 'neutralised' }
  return { text: 'CLEAR', tone: 'clear' }
}

const pad2 = (lap) => `L${String(lap).padStart(2, '0')}`
const driverCode = (driver) =>
  driver.driver_code ?? surname(driver.driver_name).slice(0, 3).toUpperCase()

/**
 * The race-control log, from the race detail and nothing else: lights out, every
 * retirement on the lap the driver last completed (with the reason when Jolpica gives one
 * more specific than "Retired"), the selected driver's real stops with their pit-lane
 * time, the neutralised laps from a simulation result when there is one, and each red
 * flag, which stands in for the field's tyre change Jolpica books as a pit stop. In lap
 * order.
 *
 * `tone` is `clear` | `out` | `pit` | `neutralised` | `red`.
 */
export function raceControlLog(race, driver, neutralizedLaps = []) {
  const rows = [{ lap: 1, order: 0, text: 'LIGHTS OUT', tone: 'clear' }]

  for (const d of race.drivers) {
    if (RUNNING_AT_FLAG.test(d.actual_status) || d.actual_position_text === 'D') continue
    const dns = towerGap(d, null, race.total_laps).text === 'DNS'
    const reason = d.actual_status && d.actual_status !== 'Retired' ? ` · ${d.actual_status.toUpperCase()}` : ''
    const text = dns ? `${driverCode(d)} DID NOT START` : `${driverCode(d)} RETIRED${reason}`
    // Out before completing a lap still reads after LIGHTS OUT, on lap 1.
    rows.push({ lap: Math.max(1, d.actual_laps_completed), order: 2, text, tone: 'out' })
  }

  if (driver) {
    for (const stop of ownActualStops(driver, race)) {
      rows.push({
        lap: stop.lap,
        order: 1,
        text: `${driverCode(driver)} PIT · ${stop.duration_seconds.toFixed(1)}s`,
        tone: 'pit',
      })
    }
  }

  for (const range of lapRangePairs(neutralizedLaps)) {
    rows.push({ lap: range[0], order: 0.5, text: `NEUTRALISED ${rangeLabel(range)}`, tone: 'neutralised' })
  }
  for (const lap of race.red_flag_laps ?? []) {
    rows.push({ lap, order: 0.6, text: 'RED FLAG · FREE TYRE CHANGE', tone: 'red' })
  }

  return rows
    .sort((a, b) => a.lap - b.lap || a.order - b.order)
    .map(({ lap, text, tone }) => ({ lap: pad2(lap), text, tone }))
}

/** `Carlos Sainz` → `Sainz`. */
export function surname(driverName) {
  return driverName.split(' ').at(-1)
}

const percent = (share) => `${Math.round(share * 100)}%`

/**
 * The Engineer's read: one sentence assembled only from numbers in the result — how often
 * the call beat the model's replay of the real strategy and by how much in the median,
 * the median finish and its 80% band (a retiree's likeliest position at their last lap
 * instead), and the caveats the numbers themselves raise. It reports shares of runs,
 * never "will be faster".
 *
 * @param {object} result     A POST /api/simulate response.
 * @param {object} driver     The race-detail driver the result is for.
 * @param {number} stopCount  Stops in the strategy that was simulated.
 */
export function engineersRead(result, driver, stopCount) {
  const name = surname(driver.driver_name)
  const distribution = result.simulated.finish_position_distribution
  const runs = Object.values(distribution).reduce((sum, count) => sum + count, 0)
  const { position, share } = likeliestFinish(distribution)
  const call = stopCount === 0 ? 'Your no-stop call' : `Your ${stopCount}-stop call`
  const odds = `P${position} in ${percent(share)} of ${runs} runs`
  const spread = finishSpread(distribution)
  const replay = `the model's replay of ${name}'s real strategy`
  const paired = result.simulated.paired
  const tenths = Math.round(paired.median_seconds * 10) / 10
  const margin =
    tenths < 0
      ? `${Math.abs(tenths).toFixed(1)}s quicker`
      : tenths > 0
        ? `${tenths.toFixed(1)}s slower`
        : 'level'
  const pace = sameAsReplay(paired)
    ? `is identical to ${replay} in all ${runs} runs`
    : nearTie(paired)
      ? `stays within ${NEAR_TIE_SECONDS}s of ${replay} in 80% of runs and is ${margin} in the median`
      : `beats ${replay} in ${percent(paired.faster_share)} of runs, loses in ${percent(paired.slower_share)} and is ${margin} in the median`

  let sentence
  if (result.baseline_time_seconds == null) {
    const last = result.lap_by_lap.at(-1)
    const lap = last?.lap ?? driver.actual_laps_completed
    const real = last?.actual_position ? ` (P${last.actual_position} in reality)` : ''
    sentence = `${name} ${outPhrase(result.finish_status ?? finishStatus(driver), lap)}. To that lap, ${call.toLowerCase()} ${pace}, with ${name} ${odds}${real}`
  } else {
    const real = /^\d+$/.test(driver.actual_position_text)
      ? ` (${name} finished P${driver.actual_position_text})`
      : ''
    // A band of one position says the same as its own share, which is the stronger figure.
    const finish = !spread
      ? odds
      : spread.low === spread.high
        ? `P${spread.median} in ${percent(spread.share)} of ${runs} runs`
        : `P${spread.median} in the median, ${finishRangeLabel(spread)} in 80% of ${runs} runs`
    sentence = `${call} ${pace}, and finishes ${finish}${real}`
  }
  if (result.pace_model.beyond_evidence) {
    sentence += '; its longest stint runs past anything driven in this race, so that part is extrapolated'
  }
  return `${sentence}.`
}
