import { teamColor, towerGap } from '../../lib/raceData'

/** The finishing order of the selected race. Each row selects its driver. */
export default function ClassificationTower({ race, selectedDriverId, onSelectDriver }) {
  const winner = race.drivers.find((driver) => driver.actual_finish_position === 1)

  return (
    <ul>
      {race.drivers.map((driver) => {
        const selected = driver.driver_id === selectedDriverId
        const gap = towerGap(driver, winner, race.total_laps)

        return (
          <li key={driver.driver_id}>
            <button
              type="button"
              aria-pressed={selected}
              aria-label={`P${driver.actual_finish_position} ${driver.driver_name}, ${gap.text}`}
              onClick={() => onSelectDriver(driver.driver_id)}
              className={`flex min-h-11 w-full items-center gap-2.5 px-4 text-left ${
                selected
                  ? 'bg-selected shadow-[inset_3px_0_0_var(--color-accent)]'
                  : 'hover:bg-panel-2 active:bg-panel-2'
              }`}
            >
              <span className="w-[22px] text-right font-mono text-[13px] text-muted tabular-nums">
                {driver.actual_finish_position}
              </span>
              <span
                aria-hidden="true"
                className="h-[18px] w-1 shrink-0"
                style={{ background: teamColor(driver.constructor_id) }}
              />
              <span className="w-11 font-mono text-sm font-bold">
                {driver.driver_code ?? driver.driver_name.split(' ').at(-1).slice(0, 3).toUpperCase()}
              </span>
              <span
                className={`ml-auto font-mono text-xs tabular-nums ${
                  gap.out ? 'text-accent-text' : 'text-text-2'
                }`}
              >
                {gap.text}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
