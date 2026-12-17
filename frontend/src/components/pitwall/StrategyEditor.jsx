import { motion } from 'framer-motion'
import {
  COMPOUNDS,
  addStop,
  buildStints,
  driverLastLap,
  finishStatus,
  formatStopCount,
  ownActualStops,
  stopDeltaLabel,
  stopLapBounds,
  teamColor,
  towerGap,
} from '../../lib/raceData'

// Static class names per compound so Tailwind can see them.
const TYRE_CLASSES = {
  soft: { bar: 'bg-tyre-soft', picked: 'border-tyre-soft text-tyre-soft' },
  medium: { bar: 'bg-tyre-medium', picked: 'border-tyre-medium text-tyre-medium' },
  hard: { bar: 'bg-tyre-hard', picked: 'border-tyre-hard text-tyre-hard' },
}
// Grey for every stint with no known compound: all of the actual race, and both opening stints.
const UNKNOWN_STINT = 'bg-[#3A3F47]'

/** Lap-ruler ticks: 1, every tenth lap, and the last lap — minus a tenth too close to it. */
function rulerTicks(totalLaps) {
  const ticks = [1]
  for (let lap = 10; lap <= totalLaps - 5; lap += 10) ticks.push(lap)
  if (totalLaps > 1) ticks.push(totalLaps)
  return ticks
}

/**
 * One strategy as a row of stints, each as wide as its laps. A retirement leaves the laps
 * after it empty, so both rows stay on the same lap scale. Segments animate their size
 * through Framer's layout transforms, which drop out under reduced motion.
 */
function StintRow({ stints, totalLaps, labelled }) {
  const lastLap = stints.at(-1)?.endLap ?? 0
  return (
    <div className="flex h-4 gap-0.5 md:h-[22px] md:gap-[3px]">
      {stints.map((stint, index) => {
        const tyre = stint.compound && TYRE_CLASSES[stint.compound]
        return (
          <motion.div
            key={index}
            layout
            transition={{ duration: 0.25 }}
            style={{ flexGrow: stint.laps, flexBasis: 0 }}
            className={`flex min-w-0 items-center overflow-hidden ${tyre ? tyre.bar : UNKNOWN_STINT}`}
          >
            {labelled && tyre && (
              <motion.span
                layout
                className="truncate pl-2 font-mono text-[11px] font-bold text-bg max-md:hidden"
              >
                {stint.compound[0].toUpperCase()} · L{stint.startLap}–{stint.endLap}
              </motion.span>
            )}
          </motion.div>
        )
      })}
      {lastLap < totalLaps && (
        <div aria-hidden="true" style={{ flexGrow: totalLaps - lastLap, flexBasis: 0 }} />
      )}
    </div>
  )
}

function Stepper({ label, lap, bounds, onChange }) {
  const button =
    'h-11 w-11 border border-line-2 bg-control text-lg disabled:opacity-35 active:bg-line'
  return (
    <div className="flex items-center">
      <button
        type="button"
        aria-label={`${label}: one lap earlier`}
        disabled={lap <= bounds.min}
        onClick={() => onChange(lap - 1)}
        className={button}
      >
        −
      </button>
      <span
        aria-live="polite"
        className="w-12 text-center font-mono text-[17px] font-bold tabular-nums md:w-16 md:text-lg"
      >
        L{lap}
      </span>
      <button
        type="button"
        aria-label={`${label}: one lap later`}
        disabled={lap >= bounds.max}
        onClick={() => onChange(lap + 1)}
        className={button}
      >
        +
      </button>
    </div>
  )
}

/** The red-flag change's lap, where the stepper would be: it can't move. */
function FixedLap({ lap }) {
  return (
    <span className="block w-[136px] text-center font-mono text-[17px] font-bold tabular-nums md:w-[152px] md:text-lg">
      L{lap}
    </span>
  )
}

function TyrePicker({ label, compound, onChange }) {
  return (
    <div role="group" aria-label={`${label}: tyre fitted`} className="flex gap-1.5 md:gap-2">
      {COMPOUNDS.map((option) => {
        const picked = option.id === compound
        return (
          <button
            key={option.id}
            type="button"
            aria-label={option.label}
            aria-pressed={picked}
            onClick={() => onChange(option.id)}
            className={`h-11 w-11 rounded-full font-mono text-sm font-bold md:text-[15px] ${
              picked
                ? `border-[3px] bg-control ${TYRE_CLASSES[option.id].picked}`
                : 'border-2 border-[#3A3F47] text-muted'
            }`}
          >
            {option.label[0]}
          </button>
        )
      })}
    </div>
  )
}

/** The real result in words: DNF for a retirement, never a delta. `out` for a non-finisher. */
function driverResult(race, driver) {
  const winner = race.drivers.find((d) => d.actual_finish_position === 1)
  const gap = towerGap(driver, winner, race.total_laps)
  const status = finishStatus(driver)
  const dsq = status === 'disqualified' || gap.text === 'DSQ'
  const out = gap.out || dsq
  const text = !out
    ? `finished P${driver.actual_finish_position} · ${gap.text}`
    : status === 'did_not_start' || gap.text === 'DNS'
      ? 'did not start'
      : dsq && !driver.actual_laps_completed
        ? 'Disqualified'
        : `${dsq ? 'Disqualified' : 'DNF'} · L${driver.actual_laps_completed}`
  return { text, out }
}

/** Desktop heading: name, team and the real result. */
function DriverHeading({ race, driver, stopCount }) {
  const { text: result, out } = driverResult(race, driver)

  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-[26px] font-bold">{driver.driver_name}</h2>
        <span className={`text-[15px] ${out ? 'text-accent-text' : 'text-muted'}`}>
          {driver.constructor_name} · {result}
        </span>
      </div>
      {stopCount != null && (
        <span className="label-mono">Strategy · {formatStopCount(stopCount)}</span>
      )}
    </div>
  )
}

/**
 * Phone heading: the driver as a card that takes you to the timing tower to change. A
 * non-finisher's result (DNF, Disqualified, did not start) sits under the name, as the
 * desktop heading shows it.
 */
function DriverCard({ race, driver, onChangeDriver }) {
  const result = driverResult(race, driver)
  return (
    <button
      type="button"
      onClick={onChangeDriver}
      aria-label={`Driver: ${driver.driver_name}. Change driver`}
      className="flex min-h-[52px] w-full items-center gap-2.5 border border-[#4A1C1F] bg-selected px-3 text-left active:bg-panel-2"
    >
      <span className="font-mono text-[13px] text-muted">P{driver.actual_finish_position}</span>
      <span
        aria-hidden="true"
        className="h-5 w-1"
        style={{ background: teamColor(driver.constructor_id) }}
      />
      <span className="min-w-0">
        <span className="block text-[17px] font-bold">{driver.driver_name}</span>
        {result.out && (
          <span className="block font-mono text-[11px] text-accent-text">{result.text}</span>
        )}
      </span>
      <span className="ml-auto shrink-0 font-mono text-[11px] text-text-2">CHANGE ▾</span>
    </button>
  )
}

/**
 * The strategy panel: who, what they actually did, what you'd do instead, and the stop
 * editor that changes it. `stops` is `[{ lap, compound }]`, kept in lap order.
 *
 * `compact` is the phone's version — a driver card instead of the heading, no lap ruler.
 */
export default function StrategyEditor({
  race,
  driver,
  stops,
  onChange,
  compact,
  noLapData,
  onChangeDriver,
}) {
  // No laps to model means no strategy to lay out: a lap-0 car would otherwise get stints.
  if (noLapData) {
    return (
      <div className="flex flex-col gap-4 md:gap-0">
        {compact ? (
          <DriverCard race={race} driver={driver} onChangeDriver={onChangeDriver} />
        ) : (
          <DriverHeading race={race} driver={driver} />
        )}
        <div className="border border-line bg-panel-2 px-3.5 py-3 md:mt-[18px]">
          <p className="label-mono text-accent-text">{noLapData}</p>
          <p className="mt-1.5 text-sm text-text-2">
            The tyre model needs racing laps past lap 1, so there's no strategy to change for
            this driver. Pick another driver from the classification.
          </p>
        </div>
      </div>
    )
  }

  const lastLap = driverLastLap(driver, race.total_laps)
  const actualStints = buildStints(driver.actual_pit_stops, lastLap)
  const yourStints = buildStints(
    stops.map((stop) => ({ lap: stop.lap, compound_in: stop.compound })),
    lastLap,
  )
  const withStop = addStop(stops, lastLap)
  const ownActual = ownActualStops(driver, race)

  const update = (index, patch) =>
    onChange(stops.map((stop, i) => (i === index ? { ...stop, ...patch } : stop)))
  const setLap = (index, lap) => {
    const { min, max } = stopLapBounds(stops, index, lastLap)
    update(index, { lap: Math.min(Math.max(lap, min), max) })
  }

  return (
    <div className="flex flex-col gap-4 md:gap-0">
      {compact ? (
        <DriverCard race={race} driver={driver} onChangeDriver={onChangeDriver} />
      ) : (
        <DriverHeading race={race} driver={driver} stopCount={stops.length} />
      )}

      <div className="md:mt-[18px]">
        {compact && (
          <div className="label-mono mb-1.5">Strategy · lap 1–{race.total_laps}</div>
        )}
        <div className="grid grid-cols-[62px_minmax(0,1fr)] items-center gap-y-1.5 md:grid-cols-[84px_minmax(0,1fr)] md:gap-y-2.5">
          {!compact && (
            <>
              <span className="label-mono">Lap</span>
              <div className="flex font-mono text-[11px] text-muted tabular-nums">
                {rulerTicks(race.total_laps).map((tick, i, ticks) => (
                  <span
                    key={tick}
                    style={i < ticks.length - 1 ? { flexGrow: ticks[i + 1] - tick, flexBasis: 0 } : undefined}
                  >
                    {tick}
                  </span>
                ))}
              </div>
            </>
          )}
          <span className="label-mono">Actual</span>
          <StintRow stints={actualStints} totalLaps={race.total_laps} />
          <span className="label-mono text-accent-text">{compact ? 'Yours' : 'Your call'}</span>
          <StintRow stints={yourStints} totalLaps={race.total_laps} labelled />
        </div>
      </div>

      <div className="flex flex-col gap-px border border-line bg-line md:mt-[22px]">
        {stops.map((stop, index) => {
          // The red-flag change is fixed: no stepper, no remove, and it isn't numbered,
          // so "Stop n" still lines up with the driver's nth stop of their own.
          const own = stops.slice(0, index).filter((s) => !s.free).length
          const label = stop.free ? 'Red flag: free change' : `Stop ${own + 1}`
          return (
            <div
              key={index}
              className="flex flex-col gap-2 bg-panel-2 px-3 py-2.5 md:flex-row md:flex-wrap md:items-center md:gap-4 md:px-3.5 md:py-3"
            >
              <div className="flex items-center gap-3 md:contents">
                <span
                  className={`label-mono shrink-0 md:order-1 ${stop.free ? 'text-accent-text' : 'w-14 text-text'}`}
                >
                  {label}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted md:order-4 md:flex-[1_1_140px] md:text-xs">
                  {stop.free ? 'Lap fixed' : stopDeltaLabel(stop, ownActual[own])}
                </span>
                {!stop.free && (
                  <button
                    type="button"
                    aria-label={`Remove ${label.toLowerCase()}`}
                    onClick={() => onChange(stops.filter((_, i) => i !== index))}
                    className="min-h-11 shrink-0 border border-line-2 px-3 font-mono text-xs text-muted active:bg-line md:order-5"
                  >
                    REMOVE
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between gap-3 md:contents">
                <div className="md:order-2">
                  {stop.free ? (
                    <FixedLap lap={stop.lap} />
                  ) : (
                    <Stepper
                      label={label}
                      lap={stop.lap}
                      bounds={stopLapBounds(stops, index, lastLap)}
                      onChange={(lap) => setLap(index, lap)}
                    />
                  )}
                </div>
                <div className="md:order-3">
                  <TyrePicker
                    label={label}
                    compound={stop.compound}
                    onChange={(compound) => update(index, { compound })}
                  />
                </div>
              </div>
            </div>
          )
        })}
        <button
          type="button"
          disabled={!withStop}
          onClick={() => withStop && onChange(withStop)}
          className="min-h-11 bg-panel px-3.5 text-left font-mono text-xs tracking-[0.1em] text-accent-text active:bg-panel-2 disabled:text-muted disabled:opacity-60"
        >
          + ADD STOP
        </button>
      </div>
      <p className="font-mono text-[11px] text-muted md:mt-2.5">
        Opening-stint compound isn't published by the data source, so it stays grey on both rows.
      </p>
    </div>
  )
}
