import LapPaceChart from '../landing/LapPaceChart'
import { buildPaceSeries, surname } from '../../lib/raceData'
import LapsStatus from './LapsStatus'

/**
 * The driver's recorded lap times. Pit in- and out-laps are gaps rather than spikes, and
 * each real stop is a marker labelled with its pit-lane time. The "your call" overlay
 * arrives with the backend's per-lap simulated times.
 *
 * @param {object} laps  `useApiResource` state for the driver's laps.
 */
export default function LapTimeTrace({ driver, laps, className = '' }) {
  return (
    <section aria-label="Lap time trace" className={`bg-panel px-6 py-5 max-md:px-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="label-mono">Lap time trace</h2>
        <span className="font-mono text-[11px] text-text-2">
          <span aria-hidden="true" className="mr-1 inline-block h-0.5 w-3.5 bg-[#8A9099] align-middle" />
          ACTUAL
        </span>
      </div>
      <LapsStatus laps={laps}>
        {(rows) => (
          <div className="mt-3 h-[200px]">
            <LapPaceChart
              id="pitwall-trace"
              theme="pitwall"
              accent="#8A9099"
              laps={buildPaceSeries(rows, driver.actual_pit_stops)}
              stops={driver.actual_pit_stops}
              ariaLabel={`${surname(driver.driver_name)}'s recorded lap times, with pit stops marked`}
            />
          </div>
        )}
      </LapsStatus>
    </section>
  )
}
