// Self-check for the Pit Wall strategy helpers. Run: node src/lib/raceData.check.js
import assert from 'node:assert/strict'
import {
  addStop,
  engineersRead,
  finishRows,
  formatDelta,
  initialStops,
  lapRanges,
  neutralisedStatus,
  raceControlLog,
  timingGridCells,
  withinModelNoise,
  likeliestFinish,
  simDelta,
  simSpread,
  stopDeltaLabel,
  stopLapBounds,
  towerGap,
} from './raceData.js'

const stops = [
  { lap: 16, compound: 'medium' },
  { lap: 41, compound: 'medium' },
]
const laps = (list) => list.map((stop) => stop.lap)

// Bounds: neighbours fence each stop in; the last stop ends one short of the last lap.
assert.deepEqual(stopLapBounds(stops, 0, 58), { min: 1, max: 40 })
assert.deepEqual(stopLapBounds(stops, 1, 58), { min: 17, max: 57 })

// addStop lands in the widest gap (17..40) and keeps order; null when nothing fits.
assert.deepEqual(laps(addStop(stops, 58)), [16, 28, 41])
assert.deepEqual(laps(addStop([], 3)), [1])
assert.equal(addStop([{ lap: 1 }, { lap: 2 }], 3), null)
assert.equal(addStop([], 1), null)

const driver = (overrides) => ({
  actual_pit_stops: [],
  actual_position_text: '1',
  actual_status: 'Finished',
  actual_laps_completed: 58,
  actual_finish_time_seconds: 4826.843,
  ...overrides,
})

// A stop on the driver's last lap (retired in the pits) is dropped.
const hamilton = driver({ actual_pit_stops: [{ lap: 7 }, { lap: 15 }], actual_laps_completed: 15 })
assert.deepEqual(laps(initialStops(hamilton, 58)), [7])

assert.equal(stopDeltaLabel({ lap: 14 }, { lap: 16 }), '2 laps earlier than actual (L16)')
assert.equal(stopDeltaLabel({ lap: 17 }, { lap: 16 }), '1 lap later than actual (L16)')
assert.equal(stopDeltaLabel({ lap: 16 }, { lap: 16 }), 'Same lap as actual')
assert.equal(stopDeltaLabel({ lap: 16 }, undefined), 'New stop')

// Tower gaps, shaped like the 2024 Australian GP.
const winner = driver({})
const gap = (overrides) => towerGap(driver(overrides), winner, 58)
assert.deepEqual(towerGap(winner, winner, 58), { text: '1:20:26.8', out: false })
assert.deepEqual(gap({ actual_finish_time_seconds: 4829.209 }), { text: '+2.366', out: false })
assert.deepEqual(gap({ actual_finish_time_seconds: 4920.065 }), { text: '+1:33.222', out: false })
assert.deepEqual(gap({ actual_status: 'Lapped', actual_laps_completed: 57 }), {
  text: '+1 LAP',
  out: false,
})
assert.deepEqual(gap({ actual_status: '+2 Laps', actual_laps_completed: 56 }), {
  text: '+2 LAPS',
  out: false,
})
// A classified retirement with a recorded time (Russell) still reads DNF, never a delta.
assert.deepEqual(
  gap({ actual_status: 'Retired', actual_laps_completed: 56, actual_finish_time_seconds: 4684.7 }),
  { text: 'DNF L56', out: true },
)
assert.deepEqual(
  gap({ actual_status: 'Retired', actual_laps_completed: 3, actual_finish_time_seconds: null }),
  { text: 'DNF L3', out: true },
)
assert.deepEqual(gap({ actual_position_text: 'D', actual_status: 'Disqualified' }), {
  text: 'DSQ',
  out: true,
})

// Simulation maths.
const result = (overrides = {}, simulated = {}, pace = {}) => ({
  baseline_time_seconds: 4826.843,
  simulated: {
    median_time_seconds: 4823.443,
    p10_time_seconds: 4818.943,
    p90_time_seconds: 4828.043,
    finish_position_distribution: { 1: 310, 2: 155, 3: 35 },
    ...simulated,
  },
  lap_by_lap: [{ lap: 58, hypothetical_position: 1, actual_position: 1 }],
  pace_model: { beyond_evidence: false, ...pace },
  ...overrides,
})
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`)

near(simDelta(result()), -3.4)
assert.equal(simDelta(result({ baseline_time_seconds: null })), null)
const spread = simSpread(result())
near(spread.p10, -7.9)
near(spread.p90, 1.2)
assert.equal(simSpread(result({ baseline_time_seconds: null })), null)

assert.equal(formatDelta(-3.4), '−3.4s')
assert.equal(formatDelta(1.25), '+1.3s')
assert.equal(formatDelta(-0.04), '0.0s')

assert.deepEqual(likeliestFinish({ 1: 310, 2: 155, 3: 35 }), { position: 1, share: 0.62 })
// A tie goes to the better position, in both the tile and the bars.
assert.equal(likeliestFinish({ 4: 250, 3: 250 }).position, 3)
const rows = finishRows({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 479 }, 3)
assert.deepEqual(rows.map((r) => r.position), [5, 6, 7])
assert.deepEqual(rows.map((r) => r.likeliest), [false, false, true])
near(rows[2].share, 479 / 500)

const sainz = { driver_name: 'Carlos Sainz', actual_position_text: '1', actual_laps_completed: 58 }
assert.equal(
  engineersRead(result(), sainz, 2),
  "Your 2-stop call is 3.4s quicker than Sainz's real race on the median run and finishes P1 in 62% of 500 runs (Sainz finished P1), but the middle 80% of runs spans both a gain and a loss.",
)
assert.equal(
  engineersRead(result({}, { p90_time_seconds: 4825 }), sainz, 1),
  "Your 1-stop call is 3.4s quicker than Sainz's real race on the median run and finishes P1 in 62% of 500 runs (Sainz finished P1).",
)
assert.equal(
  engineersRead(result({}, { median_time_seconds: 4826.86 }, { beyond_evidence: true }), sainz, 0),
  "Your no-stop call matches Sainz's real race time on the median run and finishes P1 in 62% of 500 runs (Sainz finished P1), but the middle 80% of runs spans both a gain and a loss; its longest stint runs past anything driven in this race, so that part is extrapolated.",
)
const hamiltonRetired = { driver_name: 'Lewis Hamilton', actual_position_text: 'R', actual_laps_completed: 15 }
assert.equal(
  engineersRead(
    result(
      { baseline_time_seconds: null, lap_by_lap: [{ lap: 15, hypothetical_position: 8, actual_position: 9 }] },
      { finish_position_distribution: { 8: 300, 9: 200 } },
    ),
    hamiltonRetired,
    1,
  ),
  "Hamilton retired on lap 15, so there's no race time to beat; at that point your 1-stop call has Hamilton P8 in 60% of 500 runs (P9 in reality).",
)

// Within model noise: |median delta| under half the P10–P90 band.
assert.equal(withinModelNoise(result()), true) // −3.4 vs half-width 4.55
assert.equal(withinModelNoise(result({}, { p10_time_seconds: 4820, p90_time_seconds: 4824 })), false)
assert.equal(withinModelNoise(result({ baseline_time_seconds: null })), false)

// Timing grid: lap 1 and in/out laps neutral, first clean lap a PB, fastest overrides PB.
const lapRow = (lap, t) => ({ lap, position: 1, lap_time_seconds: t })
const cells = timingGridCells(
  [lapRow(1, 90), lapRow(2, 84), lapRow(3, 85), lapRow(4, 83.5), lapRow(5, 99), lapRow(6, 92), lapRow(7, 83), lapRow(8, null)],
  [{ lap: 5 }],
)
assert.deepEqual(cells.map((c) => c.kind), ['neutral', 'pb', 'slower', 'pb', 'neutral', 'neutral', 'fastest', 'neutral'])
assert.deepEqual(timingGridCells([], []), [])

assert.deepEqual(lapRanges([58, 17, 18, 57, 40]), ['L17–18', 'L40', 'L57–58'])
assert.deepEqual(lapRanges([]), [])

// Race-control chip: CLEAR without a result, ranges with one, partial cover for a retiree.
assert.equal(neutralisedStatus(null, 58).text, 'CLEAR')
assert.equal(
  neutralisedStatus(result({}, { neutralized_laps: [17, 18, 57, 58] }), 58).text,
  'NEUTRALISED L17–18 · L57–58',
)
assert.equal(neutralisedStatus(result({ lap_by_lap: [{ lap: 15 }] }, { neutralized_laps: [] }), 58).text, 'CLEAR TO L15')

// Race-control log, in lap order.
const race = {
  drivers: [
    { ...sainz, driver_code: 'SAI', actual_status: 'Finished', actual_pit_stops: [{ lap: 16, duration_seconds: 17.62 }, { lap: 41, duration_seconds: 17.7 }] },
    { driver_code: 'VER', driver_name: 'Max Verstappen', actual_status: 'Retired', actual_position_text: 'R', actual_laps_completed: 3, actual_pit_stops: [] },
    { driver_code: 'HAM', driver_name: 'Lewis Hamilton', actual_status: 'Engine', actual_position_text: 'R', actual_laps_completed: 15, actual_pit_stops: [] },
    { driver_code: 'MAG', driver_name: 'Kevin Magnussen', actual_status: 'Lapped', actual_position_text: '10', actual_laps_completed: 57, actual_pit_stops: [] },
    { driver_code: 'XXX', driver_name: 'Dis Qualified', actual_status: 'Disqualified', actual_position_text: 'D', actual_laps_completed: 58, actual_pit_stops: [] },
  ],
}
assert.deepEqual(
  raceControlLog(race, race.drivers[0], [17, 18]).map((r) => `${r.lap} ${r.text}`),
  ['L01 LIGHTS OUT', 'L03 VER RETIRED', 'L15 HAM RETIRED · ENGINE', 'L16 SAI PIT · 17.6s', 'L17 NEUTRALISED L17–18', 'L41 SAI PIT · 17.7s'],
)
assert.deepEqual(raceControlLog(race, null).map((r) => r.text), ['LIGHTS OUT', 'VER RETIRED', 'HAM RETIRED · ENGINE'])

console.log('raceData.check: ok')
