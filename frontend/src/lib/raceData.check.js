// Self-check for the Pit Wall strategy helpers. Run: node src/lib/raceData.check.js
import assert from 'node:assert/strict'
import {
  addCallSeries,
  addStop,
  apiErrorMessage,
  buildPaceSeries,
  driverLastLap,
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
  finishRangeLabel,
  finishSpread,
  finishStatus,
  noLapDataReason,
  outPhrase,
  raceIsWet,
  simVerdict,
  stopDeltaLabel,
  stopLapBounds,
  towerGap,
  verdictLine,
  winShare,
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
assert.deepEqual(laps(initialStops(hamilton, { total_laps: 58 })), [7])

// Red flag (Mexico City 2026, flag on lap 46, change booked on 45): every car still
// running at the flag gets one fixed free stop, whatever Jolpica booked for it.
const mexico = { total_laps: 71, red_flag_laps: [46], free_change_laps: [45] }
const stopsOf = (list) => list.map((s) => `${s.lap}${s.free ? 'F' : ''}`)
const pit = (lap, duration_seconds) => ({ lap, duration_seconds })
const mx = (pits, overrides = {}) => driver({ actual_pit_stops: pits, actual_laps_completed: 71, ...overrides })
// Lead lap: the 0.0 on 45 becomes the free stop.
assert.deepEqual(stopsOf(initialStops(mx([pit(27, 22.5), pit(45, 0)]), mexico)), ['27', '45F'])
// A real stop on 44 (Hamilton) is kept next to it.
assert.deepEqual(stopsOf(initialStops(mx([pit(28, 22.7), pit(44, 23.8), pit(45, 0)]), mexico)), ['28', '44', '45F'])
// Lapped: 0.0 on 44 plus a 0.0 (Lawson) or 57s (Hirakawa) entry on 45 is one change.
assert.deepEqual(stopsOf(initialStops(mx([pit(11, 22.9), pit(42, 22.6), pit(44, 0), pit(45, 0)]), mexico)), ['11', '42', '45F'])
assert.deepEqual(
  stopsOf(initialStops(mx([pit(35, 22.9), pit(43, 23.8), pit(44, 0), pit(45, 57.3), pit(59, 23)]), mexico)),
  ['35', '43', '45F', '59'],
)
// Retired before the flag (Bottas, lap 42): no change. Out on the flag lap's predecessor: none either.
assert.deepEqual(stopsOf(initialStops(mx([pit(30, 26.7)], { actual_laps_completed: 42 }), mexico)), ['30'])
assert.deepEqual(stopsOf(initialStops(mx([], { actual_laps_completed: 45 }), mexico)), [])
// Retired after it (Bearman, lap 47): gets it.
assert.deepEqual(stopsOf(initialStops(mx([pit(40, 22.6), pit(45, 0)], { actual_laps_completed: 47 }), mexico)), ['40', '45F'])
// No stop can follow the change onto the flag lap, by hand or by ADD STOP.
const withFree = [{ lap: 27 }, { lap: 45, free: true }, { lap: 50 }]
assert.deepEqual(stopLapBounds(withFree, 2, 71), { min: 47, max: 70 })
// Edges 0,1 | 3,4 | 7: the flag lap (4) isn't room, so the new stop lands on 5.
assert.deepEqual(laps(addStop([{ lap: 1 }, { lap: 3, free: true }], 7)), [1, 3, 5])
assert.equal(addStop([{ lap: 1 }, { lap: 2, free: true }], 4), null)

// Stoppage lap: the longer of the flag lap and the one before, over 3x the median.
const mxLaps = (times) =>
  Object.entries(times).map(([lap, t]) => ({ lap: Number(lap), position: 1, lap_time_seconds: t }))
const lawson = mxLaps({ 43: 108.8, 44: 131.9, 45: 2289.8, 46: 174, 47: 121.4, 48: 81.6, 49: 80.9, 50: 80.5 })
const verstappen = mxLaps({ 44: 84, 45: 139.5, 46: 2433.4, 47: 150, 48: 80.1, 49: 79.7, 50: 79.5 })
const redPace = (rows) => buildPaceSeries(rows, [], [46]).filter((r) => r.red_flag).map((r) => r.lap)
assert.deepEqual(redPace(lawson), [45])
assert.deepEqual(redPace(verstappen), [46])
assert.deepEqual(redPace(mxLaps({ 44: 82, 45: 84, 46: 83 })), [])
assert.equal(buildPaceSeries(verstappen, [], [46]).find((r) => r.lap === 46).pace_seconds, null)
assert.deepEqual(
  timingGridCells(verstappen, [{ lap: 45 }], [46]).map((c) => c.kind),
  ['pb', 'neutral', 'red', 'slower', 'pb', 'pb', 'fastest'],
)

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
// `slower_share` defaults to the rest of the runs: no ties.
const paired = (median_seconds, faster_share, p10_seconds = -9.4, p90_seconds = 2.8, slower_share = 1 - faster_share) => ({
  median_seconds,
  p10_seconds,
  p90_seconds,
  faster_share,
  slower_share,
})
const SAME = paired(0, 0, 0, 0, 0)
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
// Identical to the replay: no run faster or slower.
assert.deepEqual(simVerdict(result({}, { paired: SAME })), { label: 'SAME AS THE REPLAY', tone: 'even', same: true })
assert.equal(verdictLine(result({}, { paired: SAME })), 'Identical to the replay in every run')
assert.equal(verdictLine(result({}, { paired: paired(-4.225, 0.682, -19.812, 8.937) })), 'Faster in 68%, slower in 32% of runs · P10 −19.8s · P90 +8.9s')
// Zero median alone isn't "same": the spread still has runs either side.
assert.equal(simVerdict(result({}, { paired: paired(0, 0.45) })).label, 'TOSS-UP')
// Ties count half a win: Verstappen, Mexico City 2026, stops [27, 45] → [25, 45], is
// 12.6% faster, 8% slower and 79.4% tied, so 0.523, not the 0.126 that read CLEARLY SLOWER.
assert.equal(winShare(paired(0, 0.126, -0.639, 0, 0.08)), 0.523)
const maxMexico = result({}, { paired: paired(0, 0.126, -0.639, 0, 0.08) })
assert.deepEqual(simVerdict(maxMexico), { label: 'TOSS-UP', tone: 'even', same: false })
assert.equal(verdictLine(maxMexico), 'Faster in 13%, slower in 8% of runs · P10 −0.6s · P90 0.0s')
// Never slower, sometimes faster: the ties lift it to LEANS FASTER.
assert.equal(simVerdict(result({}, { paired: paired(-0.2, 0.3, -3, 0, 0) })).label, 'LEANS FASTER')
// Band edges survive float noise in 1 − faster − slower.
assert.equal(winShare(paired(-1, 0.8)), 0.8)
assert.equal(winShare(paired(1, 0.2)), 0.2)
// Near tie (median rounds to 0.0, P10 and P90 within ±0.5s): a TOSS-UP whatever the share,
// and the line says how close. Real case: Hadjar, Mexico City 2026, [7, 41, 45] → [8, 41, 45].
const hadjar = result({}, { paired: paired(0, 0.138, -0.468, 0, 0.098) })
assert.deepEqual(simVerdict(hadjar), { label: 'TOSS-UP', tone: 'even', same: false })
assert.equal(verdictLine(hadjar), 'Within ±0.5s of the replay in 80% of runs · P10 −0.5s · P90 0.0s')
assert.equal(simVerdict(result({}, { paired: paired(-0.04, 0.85, -0.5, 0.01) })).label, 'TOSS-UP')
assert.equal(simVerdict(result({}, { paired: paired(0.049, 0, 0, 0.3) })).label, 'TOSS-UP')
assert.equal(simVerdict(result({}, { paired: paired(-0.05, 0.1, -0.2, 0.3) })).label, 'TOSS-UP')
// The cut-off is on what the screen shows: −0.52 and −0.55 print as −0.5s, so still a near tie.
assert.equal(simVerdict(result({}, { paired: paired(0, 0.138, -0.52, 0) })).label, 'TOSS-UP')
assert.equal(simVerdict(result({}, { paired: paired(0, 0.138, -0.55, 0.54) })).label, 'TOSS-UP')
// Just outside: a median that shows ±0.1s, or a P10/P90 that shows past 0.5s, goes back to the share.
assert.equal(simVerdict(result({}, { paired: paired(0.05, 0.1, -0.2, 0.3) })).label, 'CLEARLY SLOWER')
assert.equal(simVerdict(result({}, { paired: paired(-0.051, 0.1, -0.2, 0.3) })).label, 'CLEARLY SLOWER')
assert.equal(simVerdict(result({}, { paired: paired(0, 0.1, -0.2, 0.56) })).label, 'CLEARLY SLOWER')
assert.equal(simVerdict(result({}, { paired: paired(-0.04, 0.85, -0.56, 0.01) })).label, 'CLEARLY FASTER')
// Median, P10 and P90 all zero but some runs faster or slower: not identical, so not SAME.
assert.equal(simVerdict(result({}, { paired: paired(0, 0.08, 0, 0, 0.05) })).label, 'TOSS-UP')
const slowTail = result({}, { paired: paired(0, 0, 0, 0, 0.098) })
assert.equal(simVerdict(slowTail).same, false)
assert.notEqual(verdictLine(slowTail), 'Identical to the replay in every run')

assert.equal(formatDelta(-3.4), '−3.4s')
assert.equal(formatDelta(1.25), '+1.3s')
assert.equal(formatDelta(-0.04), '0.0s')

assert.deepEqual(likeliestFinish({ 1: 310, 2: 155, 3: 35 }), { position: 1, share: 0.62 })
// A tie goes to the better position, in both the tile and the bars.
assert.equal(likeliestFinish({ 4: 250, 3: 250 }).position, 3)
const rows = finishRows({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 479 }, 3)
assert.deepEqual(rows.map((r) => r.position), [5, 6, 7])
assert.deepEqual(rows.map((r) => r.marked), [false, false, true])
near(rows[2].share, 479 / 500)

// Two clusters (Mexico-style): the most common position is P9, but the middle run is P4.
const twoClusters = { 3: 200, 4: 50, 8: 10, 9: 240 }
assert.equal(likeliestFinish(twoClusters).position, 9)
assert.deepEqual(finishSpread(twoClusters), { median: 4, low: 3, high: 9, share: 0.1 })
assert.equal(finishRangeLabel(finishSpread(twoClusters)), 'P3–P9')
assert.equal(finishRangeLabel(finishSpread({ 1: 500 })), 'P1')
assert.match(engineersRead(result({}, { finish_position_distribution: { 1: 450, 2: 50 } }), { driver_name: 'Max Verstappen', actual_position_text: '1' }, 1), /finishes P1 in 90% of 500 runs \(/)
assert.equal(finishSpread({}), null)
// The marked (median) row is always drawn, even when it isn't among the most common.
const clusterRows = finishRows(twoClusters, 2, 4)
assert.deepEqual(clusterRows.map((r) => [r.position, r.marked]), [[4, true], [9, false]])
assert.deepEqual(finishRows(twoClusters, 6, 4).map((r) => r.position), [3, 4, 8, 9])

// Missing API fields read as dry, simulatable and classified.
assert.equal(raceIsWet({}), false)
assert.equal(raceIsWet(null), false)
assert.equal(raceIsWet({ conditions: null, simulatable: true }), false)
assert.equal(raceIsWet({ conditions: 'dry', simulatable: true }), false)
assert.equal(raceIsWet({ conditions: 'mixed' }), true)
assert.equal(raceIsWet({ conditions: 'dry', simulatable: false }), true)
assert.equal(finishStatus({}), 'classified')
assert.equal(finishStatus({ finish_status: 'disqualified' }), 'disqualified')
assert.equal(outPhrase('retired', 15), 'retired on lap 15')
assert.equal(outPhrase('disqualified', 57), 'was disqualified after lap 57')

const sainz = { driver_name: 'Carlos Sainz', actual_position_text: '1', actual_laps_completed: 58 }
assert.match(
  engineersRead(result({}, { finish_position_distribution: twoClusters }), sainz, 2),
  /finishes P4 in the median, P3–P9 in 80% of 500 runs/,
)
assert.equal(
  engineersRead(result(), sainz, 2),
  "Your 2-stop call beats the model's replay of Sainz's real strategy in 71% of runs, loses in 29% and is 3.4s quicker in the median, and finishes P1 in the median, P1–P2 in 80% of 500 runs (Sainz finished P1).",
)
assert.equal(
  engineersRead(result({}, { paired: paired(41.2, 0, 35, 47) }), sainz, 1),
  "Your 1-stop call beats the model's replay of Sainz's real strategy in 0% of runs, loses in 100% and is 41.2s slower in the median, and finishes P1 in the median, P1–P2 in 80% of 500 runs (Sainz finished P1).",
)
assert.equal(
  engineersRead(result({}, { paired: SAME }), sainz, 2),
  "Your 2-stop call is identical to the model's replay of Sainz's real strategy in all 500 runs, and finishes P1 in the median, P1–P2 in 80% of 500 runs (Sainz finished P1).",
)
assert.equal(
  engineersRead(result({}, { paired: paired(0.04, 0.48) }, { beyond_evidence: true }), sainz, 0),
  "Your no-stop call beats the model's replay of Sainz's real strategy in 48% of runs, loses in 52% and is level in the median, and finishes P1 in the median, P1–P2 in 80% of 500 runs (Sainz finished P1); its longest stint runs past anything driven in this race, so that part is extrapolated.",
)
assert.equal(
  engineersRead(hadjar, sainz, 2),
  "Your 2-stop call stays within 0.5s of the model's replay of Sainz's real strategy in 80% of runs and is level in the median, and finishes P1 in the median, P1–P2 in 80% of 500 runs (Sainz finished P1).",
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
  "Hamilton retired on lap 15. To that lap, your 1-stop call beats the model's replay of Hamilton's real strategy in 71% of runs, loses in 29% and is 3.4s quicker in the median, with Hamilton P8 in 60% of 500 runs (P9 in reality).",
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
assert.deepEqual(neutralisedStatus([3, 4, 5], [4]), { text: 'RED FLAG L4 · NEUTRALISED L3–5', tone: 'red' })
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
// A red flag replaces the driver's booked tyre change in the log.
const italy = { red_flag_laps: [4], drivers: [{ ...race.drivers[0], actual_pit_stops: [{ lap: 3, duration_seconds: 0 }, { lap: 28, duration_seconds: 24.96 }] }] }
assert.deepEqual(
  raceControlLog(italy, italy.drivers[0], [3, 4]).map((r) => `${r.lap} ${r.text}`),
  ['L01 LIGHTS OUT', 'L03 NEUTRALISED L3–4', 'L04 RED FLAG · FREE TYRE CHANGE', 'L28 SAI PIT · 25.0s'],
)

// A disqualified car with no race time reads as disqualified, never retired.
assert.match(
  engineersRead(
    result(
      { baseline_time_seconds: null, finish_status: 'disqualified', lap_by_lap: [{ lap: 57, hypothetical_position: 8, actual_position: 9 }] },
      { finish_position_distribution: { 8: 300, 9: 200 } },
    ),
    { driver_name: 'Nico Hulkenberg', actual_position_text: 'D', actual_laps_completed: 0 },
    1,
  ),
  /^Hulkenberg was disqualified after lap 57\. To that lap/,
)

// No lap data: lap 0 is not the whole race; lap 1 alone gives the tyre model nothing.
const dns = { actual_laps_completed: 0, actual_status: 'Did not start', actual_position_text: 'W', actual_pit_stops: [] }
assert.equal(driverLastLap(dns, 50), 0)
assert.equal(driverLastLap({ actual_laps_completed: null }, 50), 50)
assert.deepEqual(initialStops(dns, { total_laps: 50 }), [])
assert.equal(noLapDataReason(dns, null), 'Did not start')
assert.equal(noLapDataReason({ actual_laps_completed: 0, finish_status: 'did_not_start' }, null), 'Did not start')
assert.equal(noLapDataReason({ ...dns, actual_status: 'Retired' }, []), 'Out before completing a lap')
assert.match(noLapDataReason({ actual_laps_completed: 1 }, null), /lap 1/)
assert.equal(noLapDataReason({ actual_laps_completed: 40 }, []), 'No lap data recorded')
assert.equal(noLapDataReason({ actual_laps_completed: 40 }, null), null)
assert.equal(noLapDataReason({ actual_laps_completed: 40 }, [{ lap: 1 }]), null)
assert.equal(towerGap(dns, null, 50).text, 'DNS')
// A zero-lap DSQ with laps recorded is simulatable over the whole race.
const dsq = { actual_laps_completed: 0, actual_status: 'Disqualified', actual_position_text: 'D', actual_pit_stops: [{ lap: 20 }] }
assert.equal(driverLastLap(dsq, 57), 57)
assert.equal(noLapDataReason(dsq, null), null)
assert.equal(noLapDataReason(dsq, [{ lap: 1 }]), null)
assert.equal(noLapDataReason(dsq, []), 'No lap data recorded')
assert.deepEqual(laps(initialStops(dsq, { total_laps: 57 })), [20])
assert.equal(towerGap({ ...dns, actual_status: 'Retired' }, null, 50).text, 'DNF L0')
assert.deepEqual(
  raceControlLog({ drivers: [{ ...dns, driver_code: 'ALB' }] }, null).map((r) => `${r.lap} ${r.text}`),
  ['L01 LIGHTS OUT', 'L01 ALB DID NOT START'],
)

// API errors read as sentences, never as "API request failed (400 …)".
assert.match(apiErrorMessage(400, 'No lap-by-lap data cached for albon in 2026 round 21, so …'), /no lap data/)
assert.match(apiErrorMessage(400, 'No usable green-flag laps for gasly in 2024 round 2, so …'), /no racing laps/)
assert.equal(apiErrorMessage(404, 'Race not available.'), "This race isn't available yet. Pick another one.")
assert.equal(apiErrorMessage(404, "Driver 'x' did not take part in season 2024 round 2."), "That driver didn't take part in this race.")
assert.match(apiErrorMessage(502, 'Jolpica fetch failed: boom'), /^The server ran into a problem \(502\)/)
for (const status of [400, 404, 418, 500]) assert.doesNotMatch(apiErrorMessage(status), /API request failed/)

console.log('raceData.check: ok')
