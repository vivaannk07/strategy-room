import { Fragment } from 'react'
import PositionChart from '../landing/PositionChart'
import RequestError from '../landing/RequestError'
import { isRetryable } from '../../lib/api'
import {
  COMPOUNDS,
  MONTE_CARLO_RUNS,
  engineersRead,
  finishRangeLabel,
  finishRows,
  finishSpread,
  finishStatus,
  formatDelta,
  formatRaceTime,
  lapRanges,
  likeliestFinish,
  outPhrase,
  simulationErrorMessage,
  simVerdict,
  surname,
  verdictLine,
} from '../../lib/raceData'

/**
 * The simulation readout, as the desktop right column / phone Trace panel (`SimOutput`)
 * and the phone Strategy tab's summary card (`SimSummaryCard`).
 *
 * Both take `sim`, built by PitWallPage:
 *   - `shown`   `{ data, run }` — the last result and the run that produced it (`run` holds
 *               the race detail and driver as they were when RUN was pressed), or null
 *   - `running` a request is in flight
 *   - `stale`   the editor no longer matches the shown result's request
 *   - `error`   the error for the editor's current strategy (or the race's 409), or null
 *   - `noLapData` why this driver can't be simulated, or null
 *   - `ready`   there's a race and driver to run
 *   - `retry`   re-sends the editor's current strategy
 */

// Literal class names so Tailwind can see them.
const TYRE_TEXT = { soft: 'text-tyre-soft', medium: 'text-tyre-medium', hard: 'text-tyre-hard' }

const TIER_TILE = {
  1: { text: 'TIER 1 · DRIVER FIT', className: 'text-purple' },
  2: { text: 'TIER 2 · TEAM-MATE', className: 'text-text' },
  3: { text: 'TIER 3 · FIELD ~', className: 'text-yellow' },
  4: { text: 'TIER 4 · GENERIC ~', className: 'text-yellow' },
}

function StatusBadge({ sim }) {
  if (sim.running) {
    return <span className="bg-line-2 px-1.5 py-0.5 font-mono text-[10px] text-text">RUNNING…</span>
  }
  // An error replaces the result on screen, so there's nothing stale left to flag.
  if (sim.stale && sim.shown && !sim.error) {
    return <span className="bg-yellow px-1.5 py-0.5 font-mono text-[10px] text-bg">STALE · RUN AGAIN</span>
  }
  return null
}

/** Idle, running-with-nothing-yet and error states, shared by both shapes. */
function SimStatus({ sim, onChangeRace }) {
  if (sim.noLapData) {
    return (
      <p className="font-mono text-xs text-muted">
        Nothing to simulate for this driver. Pick another driver.
      </p>
    )
  }
  if (sim.error?.code === 'unsupported_conditions') {
    return (
      <div className="py-2">
        <p className="text-sm text-accent-text">{simulationErrorMessage(sim.error, '').trim()}</p>
        <button
          type="button"
          onClick={onChangeRace}
          className="mt-3 min-h-11 border border-line-2 bg-panel-2 px-4 text-sm font-semibold active:border-muted"
        >
          Change race
        </button>
      </div>
    )
  }
  if (sim.error) {
    return (
      <RequestError
        className="py-2"
        message={sim.error.message}
        onRetry={isRetryable(sim.error) ? sim.retry : undefined}
      />
    )
  }
  return (
    <p className="font-mono text-xs text-muted">
      {sim.running
        ? `Running ${MONTE_CARLO_RUNS} simulations…`
        : sim.ready
          ? `Press RUN to simulate this strategy ${MONTE_CARLO_RUNS} times.`
          : 'Pick a race and a driver to simulate.'}
    </p>
  )
}

/** Whose result this is — matters most once it's stale and the editor has moved on. */
function runLabel(run) {
  const stops = run.request.strategy.length
  return `${surname(run.driver.driver_name)} · ${stops} stop${stops === 1 ? '' : 's'} · ${run.race.season} R${String(run.race.round).padStart(2, '0')}`
}

/** How the run's driver finished; the result's own field first, then race detail's. */
const statusOf = (data, run) => data.finish_status ?? finishStatus(run.driver)

/**
 * The finish the headline names, and the bar it highlights: the median position for a
 * finisher (the distribution can have two clusters, so its most common position can sit
 * far from the middle run), the likeliest position at their last lap for a retiree.
 */
function headlineFinish(data) {
  const distribution = data.simulated.finish_position_distribution
  const spread = data.baseline_time_seconds == null ? null : finishSpread(distribution)
  return spread
    ? { position: spread.median, share: spread.share, spread }
    : { ...likeliestFinish(distribution), spread: null }
}

// Verdict tones (simVerdict), as literal class names so Tailwind can see them. Clearly =
// filled badge; leans = outlined badge and a softer number.
const VERDICT_STYLE = {
  faster: { number: 'text-green', badge: 'bg-green text-bg' },
  'leans-faster': { number: 'text-green/80', badge: 'border border-green/50 text-green' },
  even: { number: 'text-text-2', badge: 'border border-line-2 text-text-2' },
  'leans-slower': { number: 'text-accent-text/80', badge: 'border border-accent/60 text-accent-text' },
  slower: { number: 'text-accent-text', badge: 'bg-accent text-bg' },
}

/**
 * The headline: the median of run-for-run differences against the model's replay of the
 * real stops (the model's bias cancels), with a verdict from how often it won. The real
 * race comes second, smaller: it carries that bias. A retiree has no real race time, so
 * that line says so instead.
 */
function Headline({ data, run, size }) {
  const big = size === 'lg' ? 'text-5xl leading-[1.1]' : 'text-[34px] leading-tight'
  const verdict = simVerdict(data)
  const style = VERDICT_STYLE[verdict.tone]
  const vsActual = data.simulated.delta_vs_actual_seconds
  const retiredLap = data.lap_by_lap.at(-1)?.lap ?? run.driver.actual_laps_completed
  const disqualified = statusOf(data, run) === 'disqualified'
  // No stops at all runs one tyre the whole race: far past any stint the fit was made from.
  const noStopGuess = run.request.strategy.length === 0 && data.pace_model.beyond_evidence

  return (
    <div>
      <div className="label-mono">Δ vs model's replay of the real strategy</div>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className={`font-mono font-bold ${big} ${style.number}`}>
          {formatDelta(data.simulated.paired.median_seconds)}
        </span>
        <span className={`px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-[0.1em] ${style.badge}`}>
          {verdict.label}
        </span>
      </div>
      {/* Each segment stays whole when the line wraps at 390px ("P90 +8.9s", not "P90 / +8.9s"). */}
      <div className="font-mono text-xs text-text-2">
        {verdictLine(data)
          .split(' · ')
          .map((part, index) => (
            <Fragment key={part}>
              {index > 0 && ' · '}
              <span className="whitespace-nowrap">{part}</span>
            </Fragment>
          ))}
      </div>
      <div className="mt-1 font-mono text-[11px] text-muted">
        {vsActual == null
          ? `vs real race: ${disqualified ? 'disqualified' : `retired L${retiredLap}`}, no race time`
          : `vs real race ${formatDelta(vsActual)} (median, incl. model bias)`}
      </div>
      {noStopGuess && (
        <p className="mt-1 font-mono text-[11px] leading-snug text-yellow">
          No stops is far outside anything the model has seen in this race: one set of tyres
          for the whole distance is a guess, not a measurement. Treat this result as rough.
        </p>
      )}
      {run.race.red_flag_laps?.length > 0 && (
        <p className="mt-1 font-mono text-[11px] leading-snug text-text-2">
          Red flag race: gaps reset at the restart, so time gained before the flag mostly disappears.
        </p>
      )}
    </div>
  )
}

function Tile({ label, children, className = 'text-[22px]' }) {
  return (
    <div className="bg-panel-2 p-3">
      <div className="label-mono">{label}</div>
      <div className={`font-mono font-bold ${className}`}>{children}</div>
    </div>
  )
}

/**
 * The API's stint lengths are the oldest tyre age, and a stint's first lap is age 0, so a
 * stint from L20 to L50 comes back as 30. Laps run on the set is one more.
 */
const stintLaps = (maxTyreAge) => maxTyreAge + 1

/** The caveats api-contract.md asks for, one line each. */
function caveats(pace, run) {
  const nameOf = (id) => {
    const driver = run.race.drivers.find((d) => d.driver_id === id)
    return driver ? surname(driver.driver_name) : id
  }
  const self = surname(run.driver.driver_name)
  const lines = []
  if (pace.tier === 2) {
    const why = run.driver.actual_laps_completed < run.race.total_laps
      ? `${self} ${outPhrase(finishStatus(run.driver), run.driver.actual_laps_completed)}`
      : `${self}'s own laps couldn't be fitted`
    lines.push({ text: `Modelled from ${nameOf(pace.source_driver_id)}'s tyre wear — ${why}.`, tone: 'text-text-2' })
  }
  if (pace.tier === 3) {
    lines.push({ text: 'Approximate — the field median for this race, not this car.', tone: 'text-yellow' })
  }
  if (pace.tier === 4) {
    lines.push({ text: "Approximate — the generic compound table; this race couldn't be fitted.", tone: 'text-yellow' })
  }
  if (pace.degradation_floored) {
    lines.push({
      text: `At least ${pace.degradation_per_lap.toFixed(3)} s/lap — the fit came back flatter than any tyre behaves, so this is a floor, not a measurement.`,
      tone: 'text-yellow',
    })
  }
  if (pace.beyond_evidence) {
    lines.push({
      text: `Extrapolated — your longest stint (${stintLaps(pace.hypothetical_max_tire_age)} laps) is longer than anyone ran here (${stintLaps(pace.max_observed_stint_laps)}).`,
      tone: 'text-yellow',
    })
  }
  return lines
}

function TyreModel({ pace, run }) {
  const lines = caveats(pace, run)
  return (
    <div className="border-t border-line pt-3.5">
      <div className="label-mono mb-2.5">Tyre model</div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 font-mono text-xs">
        <span className="text-muted">Degradation (fitted)</span>
        <span>
          {pace.degradation_floored ? '≥ ' : ''}
          {pace.degradation_per_lap.toFixed(3)} s/lap
        </span>
        <span className="text-muted">Fuel effect</span>
        <span>−{pace.fuel_effect_per_lap.toFixed(3)} s/lap</span>
        <span className="text-muted">Longest real stint</span>
        <span>{stintLaps(pace.max_observed_stint_laps)} laps</span>
        <span className="text-muted">Your longest stint</span>
        <span className={pace.beyond_evidence ? 'text-yellow' : ''}>{stintLaps(pace.hypothetical_max_tire_age)} laps</span>
        {COMPOUNDS.map((compound) => (
          <span key={compound.id} className="contents">
            <span className={TYRE_TEXT[compound.id]}>{compound.label}</span>
            <span>
              {compound.ratio.toFixed(1)}×
              {compound.freshOffset === 0
                ? ' · baseline'
                : ` · ${compound.freshOffset < 0 ? '−' : '+'}${Math.abs(compound.freshOffset).toFixed(2)}s fresh`}
            </span>
          </span>
        ))}
      </div>
      {lines.length > 0 && (
        <ul className="mt-3 space-y-1.5 font-mono text-[11px] leading-snug">
          {lines.map((line) => (
            <li key={line.text} className={line.tone}>
              {line.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ResultBody({ data, run }) {
  const distribution = data.simulated.finish_position_distribution
  const finish = headlineFinish(data)
  const retired = data.baseline_time_seconds == null
  const lastLap = data.lap_by_lap.at(-1)?.lap
  const neutralised = data.simulated.neutralized_laps ?? []
  const rows = data.lap_by_lap.map((row) => ({
    lap: row.lap,
    actual_position: row.actual_position || null,
    hypothetical_position: row.hypothetical_position || null,
  }))
  const tier = TIER_TILE[data.pace_model.tier] ?? TIER_TILE[4]

  return (
    <>
      <Headline data={data} run={run} size="lg" />

      <div className="grid grid-cols-2 gap-px border border-line bg-line">
        <Tile label={retired ? `Position at L${lastLap}` : 'Finish · median'}>
          P{finish.position}
          <span className="ml-1.5 text-xs font-normal whitespace-nowrap text-text-2">
            {finish.spread && finish.spread.low !== finish.spread.high
              ? `${finishRangeLabel(finish.spread)} · 80%`
              : `${Math.round(finish.share * 100)}%`}
          </span>
        </Tile>
        <Tile label={retired ? `Time to L${lastLap}` : 'Race time'}>
          {formatRaceTime(data.simulated.median_time_seconds)}
        </Tile>
        <Tile label="Neutralised laps" className="text-sm leading-snug break-words">
          {neutralised.length ? lapRanges(neutralised).join(' ') : 'none'}
        </Tile>
        <Tile label="Tyre model" className={`text-sm leading-snug ${tier.className}`}>
          {tier.text}
        </Tile>
      </div>

      <div>
        <div className="label-mono mb-2.5">Finish position distribution</div>
        {finishRows(distribution, 6, finish.position).map((row) => (
          <div
            key={row.position}
            className="mb-2 grid grid-cols-[32px_minmax(0,1fr)_44px] items-center gap-2"
          >
            <span className="font-mono text-[13px] font-bold">P{row.position}</span>
            <div className="h-3.5 bg-control">
              <div
                className={`h-full origin-left ${row.marked ? 'bg-purple' : 'bg-[#6B6F78]'}`}
                style={{ transform: `scaleX(${row.share})` }}
              />
            </div>
            <span className="text-right font-mono text-xs text-text-2">{Math.round(row.share * 100)}%</span>
          </div>
        ))}
      </div>

      <div className="border-t border-line pt-3.5">
        <div className="label-mono mb-1.5">Engineer's read</div>
        <p className="text-[15px] leading-[1.45]">
          {engineersRead(data, run.driver, run.request.strategy.length)}
        </p>
      </div>

      <TyreModel pace={data.pace_model} run={run} />

      <div className="border-t border-line pt-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="label-mono">Position by lap</span>
          <span className="flex gap-3 font-mono text-[11px] text-text-2">
            <span>
              <span aria-hidden="true" className="mr-1 inline-block h-0.5 w-3.5 bg-[#8A9099] align-middle" />
              ACTUAL
            </span>
            <span>
              <span aria-hidden="true" className="mr-1 inline-block h-0.5 w-3.5 bg-accent align-middle" />
              YOUR CALL
            </span>
          </span>
        </div>
        <div className="h-32">
          <PositionChart
            rows={rows}
            series={['actual', 'hypothetical']}
            theme="pitwall"
            ariaLabel="Track position by lap, actual versus your call (median run)"
          />
        </div>
      </div>
    </>
  )
}

/** The full readout: desktop right column, phone Trace tab. */
export default function SimOutput({ sim, onChangeRace, className = '' }) {
  return (
    <section
      aria-label="Simulation output"
      aria-busy={sim.running}
      className={`flex flex-col gap-[18px] bg-panel px-[22px] py-5 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="label-mono">Sim output · {MONTE_CARLO_RUNS} runs</h2>
        <StatusBadge sim={sim} />
      </div>
      {sim.shown && !sim.error ? (
        <>
          <p className="-mt-3 font-mono text-[11px] text-muted">{runLabel(sim.shown.run)}</p>
          <div
            className={`flex flex-col gap-[18px] transition-opacity duration-200 ${
              sim.stale || sim.running ? 'opacity-45' : ''
            }`}
          >
            <ResultBody data={sim.shown.data} run={sim.shown.run} />
          </div>
        </>
      ) : (
        <SimStatus sim={sim} onChangeRace={onChangeRace} />
      )}
    </section>
  )
}

/** The phone Strategy tab's summary: headline, spread and the distribution as one bar. */
export function SimSummaryCard({ sim, onChangeRace, onFullReadout }) {
  const data = sim.shown?.data
  const finish = data ? headlineFinish(data) : null
  const rows = data ? finishRows(data.simulated.finish_position_distribution, 3, finish.position) : []
  const lastLap = data?.lap_by_lap.at(-1)?.lap

  return (
    <section
      aria-label="Simulation summary"
      aria-busy={sim.running}
      className="border border-line bg-panel p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="label-mono">Sim · {MONTE_CARLO_RUNS} runs</h2>
        <StatusBadge sim={sim} />
      </div>
      {data && !sim.error ? (
        <>
          <p className="mt-0.5 font-mono text-[10px] text-muted">{runLabel(sim.shown.run)}</p>
          <div
            className={`mt-1 transition-opacity duration-200 ${sim.stale || sim.running ? 'opacity-45' : ''}`}
          >
            <Headline data={data} run={sim.shown.run} size="sm" />
            <div className="mt-2 flex h-2.5 gap-1" aria-hidden="true">
              {rows.map((row) => (
                <div
                  key={row.position}
                  style={{ flexGrow: row.share, flexBasis: 0 }}
                  className={row.marked ? 'bg-purple' : 'bg-[#6B6F78]'}
                />
              ))}
            </div>
            <div className="mt-1 flex justify-between font-mono text-[11px] text-text-2">
              {rows.map((row) => (
                <span key={row.position}>
                  P{row.position} {Math.round(row.share * 100)}%
                </span>
              ))}
            </div>
            {/* The purple bar, said in words: the same finish the full readout's tile names. */}
            <p className="mt-1 font-mono text-[11px] text-text">
              {finish.spread
                ? `Finish P${finish.position} (median)${
                    finish.spread.low === finish.spread.high
                      ? ''
                      : ` · ${finishRangeLabel(finish.spread)} in 80% of runs`
                  }`
                : `P${finish.position} at L${lastLap} · ${Math.round(finish.share * 100)}% of runs`}
            </p>
          </div>
          <button
            type="button"
            onClick={onFullReadout}
            className="mt-2 min-h-11 w-full border border-line-2 font-mono text-[11px] tracking-[0.1em] text-text-2 active:bg-panel-2"
          >
            FULL READOUT ▸
          </button>
        </>
      ) : (
        <div className="mt-2">
          <SimStatus sim={sim} onChangeRace={onChangeRace} />
        </div>
      )}
    </section>
  )
}
