import { CIRCUIT_OUTLINES, OUTLINE_VIEWBOX } from '../../data/circuitOutlines'

/**
 * The race's circuit outline: a dark ribbon with a lighter centre line, under the race's own
 * circuit name (Jolpica's `circuit_name`) and the dataset's lap length. Only geometry — the dataset marks no start/finish line, and there's no
 * race-wide position data, so there are no sector colours, car dots or S/F marker.
 */
export default function TrackPanel({ race, className = '' }) {
  const outline = CIRCUIT_OUTLINES[race.circuit_id]
  const name = race.circuit_name

  return (
    <section
      aria-label="Track map"
      className={`flex flex-col bg-panel px-6 py-5 max-md:px-4 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="label-mono">Track map · {name}</h2>
        {outline && (
          <span className="font-mono text-[11px] text-text-2 tabular-nums">
            {(outline.lengthM / 1000).toFixed(3)} KM
          </span>
        )}
      </div>
      {outline ? (
        // Centred in whatever height the row gives the panel (race control sets it on desktop).
        <div className="mt-2 flex flex-1 items-center">
          <svg
            viewBox={OUTLINE_VIEWBOX}
            role="img"
            aria-label={`${name} circuit outline`}
            className="block h-auto max-h-[300px] w-full"
          >
            <path
              d={outline.path}
              fill="none"
              stroke="#1A1D22"
              strokeWidth="14"
              strokeLinejoin="round"
            />
            <path
              d={outline.path}
              fill="none"
              stroke="#8A9099"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      ) : (
        <p className="flex flex-1 items-center justify-center py-10 font-mono text-xs text-muted">
          No outline for this circuit
        </p>
      )}
    </section>
  )
}
