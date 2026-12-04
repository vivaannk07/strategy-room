// Self-check for the Pit Wall strategy helpers. Run: node src/lib/raceData.check.js
import assert from 'node:assert/strict'
import {
  addCallSeries,
  addStop,
  engineersRead,
  finishRows,
  formatDelta,
  initialStops,
  lapRanges,
  neutralisedStatus,
  raceNeutralisedLaps,
  raceControlLog,
  timingGridCells,
  likeliestFinish,
  simVerdict,
  stopDeltaLabel,
  stopLapBounds,
  towerGap,
  verdictLine,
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

// Simulation maths. The headline and verdict come from `paired`: run i minus control run i.
const paired = (median_seconds, faster_share, p10_seconds = -9.4, p90_seconds = 2.8) => ({
  median_seconds,
  p10_seconds,
  p90_seconds,
  faster_share,
})
const SAME = paired(0, 0, 0, 0)
const result = (overrides = {}, simulated = {}, pace = {}) => ({
  baseline_time_seconds: 4826.843,
  simulated: {
    delta_vs_actual_seconds: -4.2,
    paired: paired(-3.4, 0.71),
    finish_position_distribution: { 1: 310, 2: 155, 3: 35 },
    ...simulated,
  },
  lap_by_lap: [{ lap: 58, hypothetical_position: 1, actual_position: 1 }],
  pace_model: { beyond_evidence: false, ...pace },
  ...overrides,
})
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`)

// Verdict bands include their lower bound.
const verdict = (share, median = -1) => simVerdict(result({}, { paired: paired(median, share) })).label
assert.equal(verdict(0.95), 'CLEARLY FASTER')
assert.equal(verdict(0.8), 'CLEARLY FASTER')
assert.equal(verdict(0.79), 'LEANS FASTER')
assert.equal(verdict(0.6), 'LEANS FASTER')
assert.equal(verdict(0.59), 'TOSS-UP')
assert.equal(verdict(0.4), 'TOSS-UP')
assert.equal(verdict(0.39), 'LEANS SLOWER')
assert.equal(verdict(0.2), 'LEANS SLOWER')
assert.equal(verdict(0.19), 'CLEARLY SLOWER')
assert.equal(verdict(0), 'CLEARLY SLOWER')
// The share decides, not the median's sign: a negative median with a low share still leans slower.
assert.deepEqual(simVerdict(result({}, { paired: paired(-0.6, 0.3) })), { label: 'LEANS SLOWER', tone: 'leans-slower', same: false })
// Identical to the replay: every difference 0, and a tie isn't a win, so the share is 0 — not CLEARLY SLOWER.
assert.deepEqual(simVerdict(result({}, { paired: SAME })), { label: 'SAME AS THE REPLAY', tone: 'even', same: true })
assert.equal(verdictLine(result({}, { paired: SAME })), 'Identical to the replay in every run')
assert.equal(verdictLine(result({}, { paired: paired(-4.225, 0.682, -19.812, 8.937) })), 'Faster in 68% of runs · P10 −19.8s · P90 +8.9s')
// Zero median alone isn't "same": the spread still has runs either side.
assert.equal(simVerdict(result({}, { paired: paired(0, 0.45) })).label, 'TOSS-UP')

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
  "Your 2-stop call beats the model's replay of Sainz's real strategy in 71% of runs, by 3.4s in the median, and finishes P1 in 62% of 500 runs (Sainz finished P1).",
)
assert.equal(
  engineersRead(result({}, { paired: paired(41.2, 0, 35, 47) }), sainz, 1),
  "Your 1-stop call beats the model's replay of Sainz's real strategy in 0% of runs and loses by 41.2s in the median, and finishes P1 in 62% of 500 runs (Sainz finished P1).",
)
assert.equal(
  engineersRead(result({}, { paired: SAME }), sainz, 2),
  "Your 2-stop call is identical to the model's replay of Sainz's real strategy in all 500 runs, and finishes P1 in 62% of 500 runs (Sainz finished P1).",
)
assert.equal(
  engineersRead(result({}, { paired: paired(0.04, 0.48) }, { beyond_evidence: true }), sainz, 0),
  "Your no-stop call beats the model's replay of Sainz's real strategy in 48% of runs and is level in the median, and finishes P1 in 62% of 500 runs (Sainz finished P1); its longest stint runs past anything driven in this race, so that part is extrapolated.",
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
  "Hamilton retired on lap 15. To that lap, your 1-stop call beats the model's replay of Hamilton's real strategy in 71% of runs, by 3.4s in the median, with Hamilton P8 in 60% of 500 runs (P9 in reality).",
)

// Your-call series: median-run lap times, with the user's in/out laps as gaps.
const callRows = addCallSeries(
  [{ lap: 16 }, { lap: 17 }, { lap: 18 }, { lap: 19 }, { lap: 20 }],
  [16, 17, 18, 19].map((lap) => ({ lap, hypothetical_lap_time_seconds: 80 + lap })),
  [17],
)
assert.deepEqual(callRows.map((r) => r.call_seconds), [96, null, null, 99, null])
assert.deepEqual(callRows.map((r) => r.call_lap_time_seconds), [96, 97, 98, 99, null])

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

// Race control: race detail's laps before any run; a result fills in an unfitted race.
assert.equal(neutralisedStatus([]).text, 'CLEAR')
assert.equal(neutralisedStatus([17, 18, 57, 58]).text, 'NEUTRALISED L17–18 · L57–58')
assert.deepEqual(raceNeutralisedLaps({ neutralized_laps: [17, 18] }, null), [17, 18])
assert.deepEqual(raceNeutralisedLaps({ neutralized_laps: [] }, result({}, { neutralized_laps: [40] })), [40])
assert.deepEqual(raceNeutralisedLaps({}, null), [])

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
