import LapPaceChart from '../landing/LapPaceChart'
import { addCallSeries, buildPaceSeries, surname } from '../../lib/raceData'
import LapsStatus from './LapsStatus'

function LegendKey({ color, children }) {
  return (
    <span>
      <span aria-hidden="true" className="mr-1 inline-block h-0.5 w-3.5 align-middle" style={{ background: color }} />
      {children}
    </span>
  )
}

/**
 * The driver's recorded lap times. Pit in- and out-laps are gaps rather than spikes, and
 * each real stop is a marker labelled with its pit-lane time. With a result for this
 * driver, "your call" draws on top in red: the median run's lap times from `lap_by_lap`,
 * gapped and marked at the stops that run used.
 *
 * @param {object} laps  `useApiResource` state for the driver's laps.
 * @param {object|null} call  `{ data, run }` — the last sim result for this race and driver.
 * @param {boolean} stale  The editor has moved on from `call`'s request.
 */
export default function LapTimeTrace({ driver, laps, call = null, stale = false, className = '' }) {
  const callStops = call?.run.request.strategy.map((stop) => stop.lap)

  return (
    <section aria-label="Lap time trace" className={`bg-panel px-6 py-5 max-md:px-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="label-mono">Lap time trace</h2>
        <span className="flex gap-4 font-mono text-[11px] text-text-2">
          <LegendKey color="#8A9099">ACTUAL</LegendKey>
          {call && <LegendKey color="#FF3B30">YOUR CALL · MEDIAN RUN{stale ? ' · STALE' : ''}</LegendKey>}
        </span>
      </div>
      <LapsStatus laps={laps}>
        {(rows) => {
          const series = buildPaceSeries(rows, driver.actual_pit_stops)
          return (
            <div className="mt-3 h-[200px]">
              <LapPaceChart
                id="pitwall-trace"
                theme="pitwall"
                accent="#8A9099"
                laps={call ? addCallSeries(series, call.data.lap_by_lap, callStops) : series}
                stops={driver.actual_pit_stops}
                callStops={callStops}
                callDim={stale}
                ariaLabel={
                  call
                    ? `${surname(driver.driver_name)}'s recorded lap times against your call's median run, with both sets of stops marked`
                    : `${surname(driver.driver_name)}'s recorded lap times, with pit stops marked`
                }
              />
            </div>
          )
        }}
      </LapsStatus>
    </section>
  )
}
