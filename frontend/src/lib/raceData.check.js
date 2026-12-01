// Self-check for the Pit Wall strategy helpers. Run: node src/lib/raceData.check.js
import assert from 'node:assert/strict'
import { addStop, initialStops, stopDeltaLabel, stopLapBounds, towerGap } from './raceData.js'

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

console.log('raceData.check: ok')
