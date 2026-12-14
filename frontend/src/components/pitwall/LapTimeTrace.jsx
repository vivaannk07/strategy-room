import LapPaceChart, { RED_FLAG_COLOR } from '../landing/LapPaceChart'
import { addCallSeries, buildPaceSeries, ownActualStops, surname } from '../../lib/raceData'
import LapsStatus from './LapsStatus'

function LegendKey({ color, children, bar = false }) {
  return (
    <span>
      <span
        aria-hidden="true"
        className={`mr-1 inline-block align-middle ${bar ? 'h-3 w-0.5' : 'h-0.5 w-3.5'}`}
        style={{ background: color }}
      />
      {children}
    </span>
  )
}

/**
 * The driver's recorded lap times. Pit in- and out-laps are gaps rather than spikes, and
 * each real stop is a marker labelled with its pit-lane time. With a result for this
 * driver, "your call" draws on top in red: the median run's lap times from `lap_by_lap`,
 * gapped and marked at the stops that run used. A red flag's stoppage lap is a gap on both
 * lines, marked solid and named in the legend, in place of the tyre change Jolpica books
 * for the field as a stop.
 *
 * @param {object} laps  `useApiResource` state for the driver's laps.
 * @param {object|null} call  `{ data, run }` — the last sim result for this race and driver.
 * @param {boolean} stale  The editor has moved on from `call`'s request.
 */
export default function LapTimeTrace({ race, driver, laps, call = null, stale = false, className = '' }) {
  const callStops = call?.run.request.strategy.map((stop) => stop.lap)
  const redFlagLaps = race.red_flag_laps ?? []
  const series = laps.status === 'ready' ? buildPaceSeries(laps.data, driver.actual_pit_stops, redFlagLaps) : []
  const stoppage = series.filter((row) => row.red_flag).map((row) => `L${row.lap}`)

  return (
    <section aria-label="Lap time trace" className={`bg-panel px-6 py-5 max-md:px-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="label-mono">Lap time trace</h2>
        <span className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-text-2">
          <LegendKey color="#8A9099">ACTUAL</LegendKey>
          {stoppage.length > 0 && (
            <LegendKey color={RED_FLAG_COLOR} bar>
              <span className="text-accent-text">RED FLAG {stoppage.join(' ')}</span>
            </LegendKey>
          )}
          {call && <LegendKey color="#FF3B30">YOUR CALL · MEDIAN RUN{stale ? ' · STALE' : ''}</LegendKey>}
        </span>
      </div>
      <LapsStatus laps={laps}>
        {() => (
          <div className="mt-3 h-[200px]">
            <LapPaceChart
              id="pitwall-trace"
              theme="pitwall"
              accent="#8A9099"
              laps={call ? addCallSeries(series, call.data.lap_by_lap, callStops, redFlagLaps) : series}
              stops={ownActualStops(driver, race)}
              callStops={callStops}
              callDim={stale}
              ariaLabel={
                call
                  ? `${surname(driver.driver_name)}'s recorded lap times against your call's median run, with both sets of stops marked`
                  : `${surname(driver.driver_name)}'s recorded lap times, with pit stops marked`
              }
            />
          </div>
        )}
      </LapsStatus>
    </section>
  )
}
