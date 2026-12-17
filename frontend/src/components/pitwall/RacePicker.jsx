import { useEffect, useRef } from 'react'
import RequestError from '../landing/RequestError'
import { isRetryable } from '../../lib/api'
import { raceIsWet } from '../../lib/raceData'

/**
 * The race list in a native modal `<dialog>` — focus trapping, Escape and the backdrop
 * come from the browser. `open` drives it; every way of closing reports back through
 * `onClose`.
 *
 * @param {object} races  `useApiResource` state for GET /api/races.
 */
export default function RacePicker({ open, onClose, races, selectedRace, onSelectRace }) {
  const dialog = useRef(null)

  useEffect(() => {
    const node = dialog.current
    if (open && !node.open) node.showModal()
    if (!open && node.open) node.close()
  }, [open])

  const isSelected = (race) =>
    race.season === selectedRace?.season && race.round === selectedRace?.round

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      // A click whose target is the dialog itself landed on the backdrop — the content
      // wrapper below fills the box, so clicks inside never reach this element.
      onClick={(event) => event.target === event.currentTarget && onClose()}
      aria-labelledby="race-picker-title"
      className="m-auto max-h-[min(80dvh,640px)] w-[min(100%-32px,480px)] border border-line-2 bg-panel p-0 font-display text-text backdrop:bg-black/70"
    >
      <div className="flex max-h-[inherit] flex-col">
        <div className="flex items-center justify-between border-b border-line pl-4">
          <h2 id="race-picker-title" className="label-mono">
            Change race
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-11 w-11 text-lg text-muted hover:text-text active:text-text"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto">
          {races.status === 'loading' && <p className="p-4 text-sm text-muted">Loading races…</p>}
          {races.status === 'error' && (
            <RequestError
              className="p-4"
              message={races.error.message}
              onRetry={isRetryable(races.error) ? races.retry : undefined}
            />
          )}
          {races.status === 'ready' && races.data.length === 0 && (
            <p className="p-4 text-sm text-muted">No races are cached yet.</p>
          )}
          {races.status === 'ready' && (
            <ul>
              {races.data.map((race) => (
                <li key={`${race.season}-${race.round}`}>
                  <button
                    type="button"
                    aria-pressed={isSelected(race)}
                    onClick={() => onSelectRace(race)}
                    className={`flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left ${
                      isSelected(race)
                        ? 'bg-selected shadow-[inset_3px_0_0_var(--color-accent)]'
                        : 'hover:bg-panel-2 active:bg-panel-2'
                    }`}
                  >
                    <span className="w-20 shrink-0 font-mono text-xs text-muted tabular-nums">
                      {race.season} · R{String(race.round).padStart(2, '0')}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-semibold">{race.race_name}</span>
                    {raceIsWet(race) && (
                      <span className="shrink-0 border border-accent/50 px-1.5 py-0.5 font-mono text-[10px] text-accent-text">
                        WET<span className="sr-only">, can't simulate</span>
                      </span>
                    )}
                    <span className="shrink-0 font-mono text-xs text-muted tabular-nums">
                      {race.date}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  )
}
