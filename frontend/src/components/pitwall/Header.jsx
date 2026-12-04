import { motion, useReducedMotion } from 'framer-motion'

/**
 * The Pit Wall's top bar, in two shapes: the full session bar from 768px up, and the
 * phone's wordmark row plus one-line session strip. Both carry the RUN button.
 */

const shortRaceName = (name) => name.replace('Grand Prix', 'GP').toUpperCase()
const roundLabel = (race) => `${race.season} · R${String(race.round).padStart(2, '0')}`

function Wordmark({ size = 'md' }) {
  return (
    <div className="flex items-center gap-2.5">
      <div
        aria-hidden="true"
        className={`-skew-x-[14deg] bg-accent ${size === 'md' ? 'h-7 w-1.5' : 'h-[22px] w-[5px]'}`}
      />
      <div
        className={`font-bold tracking-[0.06em] ${size === 'md' ? 'text-xl' : 'text-base'}`}
      >
        STRATEGY ROOM
      </div>
    </div>
  )
}

/** Green "dry" by default; red only once the API has refused the race with a 409. */
function ConditionsChip({ conditions, short = false }) {
  const mixed = conditions === 'mixed'
  const text = mixed
    ? short
      ? "● WET/MIXED"
      : "● WET/MIXED · CAN'T SIMULATE"
    : short
      ? '● DRY'
      : '● DRY · SIMULATABLE'

  return (
    <span
      className={
        short
          ? mixed
            ? 'text-accent-text'
            : 'text-green'
          : `border px-2.5 py-1.5 ${
              mixed
                ? 'border-accent/50 bg-selected text-accent-text'
                : 'border-[#1F4D33] bg-[#0F1F17] text-green'
            }`
      }
    >
      {text}
    </span>
  )
}

/**
 * Runs the simulation. While a run is in flight it's disabled and shows an indeterminate
 * bar sweeping along its foot — the API reports no progress, so the bar claims none.
 * Under reduced motion the bar sits still across the whole foot instead.
 */
function RunButton({ run, label, runningLabel }) {
  const reduceMotion = useReducedMotion()
  return (
    <button
      type="button"
      onClick={run.onRun}
      disabled={run.disabled || run.running}
      aria-busy={run.running}
      className="relative min-h-11 shrink-0 overflow-hidden bg-accent px-4 font-mono text-[13px] font-bold tracking-[0.08em] text-bg disabled:cursor-not-allowed disabled:bg-[#8A2A24] disabled:text-text md:px-5"
    >
      {run.running ? runningLabel : label}
      {run.running && reduceMotion && (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-text/60" />
      )}
      {run.running && !reduceMotion && (
        <motion.span
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-[3px] w-1/3 bg-text"
          initial={{ x: '-100%' }}
          animate={{ x: '300%' }}
          transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
        />
      )}
    </button>
  )
}

/**
 * 768px and up. `race` is the race summary; `totalLaps` arrives with the race detail.
 * `run` is `{ onRun, running, disabled }`.
 */
export function Header({ race, totalLaps, conditions, onChangeRace, run }) {
  return (
    <header className="flex flex-wrap items-center gap-4 border-b border-line bg-panel px-6 pt-[calc(10px+env(safe-area-inset-top))] pb-2.5">
      <Wordmark />
      <div className="flex flex-[1_1_400px] flex-wrap gap-1.5 font-mono text-xs text-text-2">
        {race && (
          <>
            <span className="border border-line bg-panel-2 px-2.5 py-1.5">{roundLabel(race)}</span>
            <span className="border border-line bg-panel-2 px-2.5 py-1.5">
              {shortRaceName(race.race_name)} · {race.circuit_name.toUpperCase()}
            </span>
            {totalLaps != null && (
              <span className="border border-line bg-panel-2 px-2.5 py-1.5">{totalLaps} LAPS</span>
            )}
            <ConditionsChip conditions={conditions} />
          </>
        )}
      </div>
      <button
        type="button"
        onClick={onChangeRace}
        className="min-h-11 border border-line-2 bg-panel-2 px-4 text-sm font-semibold hover:border-muted active:border-muted"
      >
        Change race
      </button>
      <RunButton run={run} label="RUN 500 SIMS ▸" runningLabel="RUNNING 500 SIMS…" />
    </header>
  )
}

/** Under 768px: wordmark and RUN, then a session strip that opens the race picker. */
export function PhoneHeader({ race, totalLaps, conditions, onChangeRace, run }) {
  const session = race
    ? [shortRaceName(race.race_name), roundLabel(race), totalLaps != null && `${totalLaps} LAPS`]
        .filter(Boolean)
        .join(' · ')
    : 'Pick a race'

  return (
    <header className="border-b border-line bg-panel pt-[env(safe-area-inset-top)]">
      <div className="flex items-center gap-2.5 px-4 pt-2 pb-2">
        <div className="flex-1">
          <Wordmark size="sm" />
        </div>
        <RunButton run={run} label="RUN ▸" runningLabel="RUNNING…" />
      </div>
      <button
        type="button"
        onClick={onChangeRace}
        aria-label={`Change race. Current: ${session}`}
        className="flex min-h-11 w-full items-center gap-3 border-t border-line px-4 text-left font-mono text-[11px] text-text-2 active:bg-panel-2"
      >
        <span className="min-w-0 flex-1 truncate">{session}</span>
        {race && <ConditionsChip conditions={conditions} short />}
        <span aria-hidden="true" className="text-muted">
          ▾
        </span>
      </button>
    </header>
  )
}
