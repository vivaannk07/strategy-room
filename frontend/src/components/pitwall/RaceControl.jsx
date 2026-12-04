import { neutralisedStatus, raceControlLog } from '../../lib/raceData'

const TONE_TEXT = {
  clear: 'text-green',
  out: 'text-accent-text',
  pit: 'text-text',
  neutralised: 'text-yellow',
}

/**
 * Race control, from what the data actually holds. There's no flag feed, so there's no
 * SC-versus-VSC call and no sectors: the chip reports the neutralised laps the last
 * simulation for this race detected, and CLEAR otherwise.
 *
 * @param {object|null} result  The last POST /api/simulate result for this race, if any.
 */
export default function RaceControl({ race, driver, result, className = '' }) {
  const status = neutralisedStatus(result, race.total_laps)
  const log = raceControlLog(race, driver, result?.simulated.neutralized_laps ?? [])

  return (
    <section
      aria-label="Race control"
      className={`flex flex-col gap-3 bg-panel px-[22px] py-5 max-md:px-4 ${className}`}
    >
      <h2 className="label-mono">Race control</h2>
      <div>
        <div
          className={`px-2 py-2.5 text-center font-mono text-[11px] font-bold ${
            status.tone === 'neutralised'
              ? 'border border-yellow/40 bg-[#1F1A05] text-yellow'
              : 'border border-[#1F4D33] bg-[#0F1F17] text-green'
          }`}
        >
          {status.text}
        </div>
        {status.note && <p className="mt-1.5 font-mono text-[11px] text-muted">{status.note}</p>}
      </div>
      <ol className="border-t border-line">
        {log.map((row, index) => (
          <li
            key={index}
            className="grid grid-cols-[40px_minmax(0,1fr)] gap-2 border-b border-[#1A1D22] py-[7px] font-mono text-xs"
          >
            <span className="text-muted">{row.lap}</span>
            <span className={TONE_TEXT[row.tone]}>{row.text}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
