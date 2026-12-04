import { formatLapTime, surname, timingGridCells } from '../../lib/raceData'
import LapsStatus from './LapsStatus'

// The mockup's green and yellow fail 4.5:1 under 9px white numbers, so both are a shade
// darker here; purple and grey pass as drawn.
const KINDS = {
  fastest: { cell: 'bg-[#7C4DDB]', label: 'Fastest', words: 'fastest lap' },
  pb: { cell: 'bg-[#187A45]', label: 'Personal best', words: 'personal best' },
  slower: { cell: 'bg-[#6E5D00]', label: 'Slower', words: 'slower' },
  neutral: { cell: 'bg-line-2', label: 'Pit / lap 1', words: 'lap 1 or pit lap' },
}

/**
 * One cell per recorded lap, coloured the way a timing screen does. The cells aren't
 * interactive — the lap times themselves are in the trace's tooltip — but each carries
 * its time for screen readers.
 */
export default function LapTimingGrid({ driver, laps, className = '' }) {
  return (
    <section aria-label="Lap timing" className={`bg-panel px-6 py-5 max-md:px-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="label-mono">
          Lap timing · {surname(driver.driver_name)}
          {laps.status === 'ready' && laps.data.length > 0 && ` · laps 1–${laps.data.at(-1).lap}`}
        </h2>
        <ul className="flex flex-wrap gap-x-3.5 gap-y-1 font-mono text-[11px] text-text-2 uppercase">
          {Object.entries(KINDS).map(([kind, { cell, label }]) => (
            <li key={kind}>
              <span aria-hidden="true" className={`mr-1 inline-block h-2.5 w-2.5 align-middle ${cell}`} />
              {label}
            </li>
          ))}
        </ul>
      </div>
      <LapsStatus laps={laps}>
        {(rows) => (
          <ol className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(17px,1fr))] gap-0.5 md:grid-cols-[repeat(29,minmax(0,1fr))]">
            {timingGridCells(rows, driver.actual_pit_stops).map((c) => (
              <li
                key={c.lap}
                aria-label={`Lap ${c.lap}${c.time != null ? `, ${formatLapTime(c.time, 3)}` : ''}, ${KINDS[c.kind].words}`}
                className={`flex h-[26px] items-center justify-center font-mono text-[9px] text-text ${KINDS[c.kind].cell}`}
              >
                {c.lap}
              </li>
            ))}
          </ol>
        )}
      </LapsStatus>
    </section>
  )
}
