import { neutralisedStatus, raceControlLog, raceNeutralisedLaps } from '../../lib/raceData'

const TONE_TEXT = {
  clear: 'text-green',
  out: 'text-accent-text',
  pit: 'text-text',
  neutralised: 'text-yellow',
  red: 'font-bold text-accent-text',
}

// Chip per tone: a red flag is red and filled, a safety car yellow, a clear race green.
const CHIP = {
  red: 'border border-accent bg-selected text-accent-text',
  neutralised: 'border border-yellow/40 bg-[#1F1A05] text-yellow',
  clear: 'border border-[#1F4D33] bg-[#0F1F17] text-green',
}

/**
 * Race control, from what the data actually holds. There's no flag feed, so there's no
 * SC-versus-VSC call and no sectors: the chip reports the race's neutralised laps from
 * race detail, and CLEAR otherwise.
 *
 * @param {object|null} result  The last POST /api/simulate result for this race, if any —
 *                              only read while race detail has no fitted laps yet.
 */
export default function RaceControl({ race, driver, result, className = '' }) {
  const neutralised = raceNeutralisedLaps(race, result)
  const status = neutralisedStatus(neutralised, race.red_flag_laps ?? [])
  const log = raceControlLog(race, driver, neutralised)

  return (
    <section
      aria-label="Race control"
      className={`flex flex-col gap-3 bg-panel px-[22px] py-5 max-md:px-4 ${className}`}
    >
      <h2 className="label-mono">Race control</h2>
      <div
        className={`px-2 py-2.5 text-center font-mono text-[11px] font-bold ${CHIP[status.tone]}`}
      >
        {status.text}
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
