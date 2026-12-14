import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { formatLapTime } from '../../lib/raceData'

/**
 * Colours and line treatment per surface. `story` is the scroll story's filled area that
 * bridges the pit laps; `pitwall` is a bare line that breaks at them, in the Pit Wall
 * tokens. Axis and stop labels are 10px text, so each theme's label colours clear 4.5:1.
 */
const THEMES = {
  story: {
    grid: '#262626',
    axis: '#a3a3a3',
    cursor: '#525252',
    stop: '#a3a3a3',
    stopLabel: '#a3a3a3',
    dotStroke: '#0a0a0a',
    fill: true,
    bridgePits: true,
    tooltip: 'rounded-lg border border-neutral-700 bg-neutral-950/95',
  },
  pitwall: {
    grid: '#22262D',
    axis: '#9AA0A8',
    cursor: '#5A606A',
    stop: '#5A606A',
    stopLabel: '#9AA0A8',
    dotStroke: '#0A0B0D',
    fill: false,
    bridgePits: false,
    tooltip: 'border border-line-2 bg-panel font-mono',
  },
}

/** Pit Wall accent: "Your call" lines and markers. */
const CALL_COLOR = '#FF3B30'

/** The red-flag stoppage marker: darker and solid, so it can't pass for a your-call stop. */
export const RED_FLAG_COLOR = '#B3261E'

/** Lap ticks that stay readable at 390px: every tenth lap, plus the last one. */
function lapTicks(laps) {
  const last = laps.at(-1)?.lap ?? 0
  const ticks = [1]
  for (let lap = 10; lap < last - 4; lap += 10) ticks.push(lap)
  if (last > 1) ticks.push(last)
  return ticks
}

/**
 * Whole-second bounds around the racing laps.
 *
 * The top is taken from the 90th percentile rather than the slowest lap: recorded timing
 * includes lap 1 and safety-car laps, several seconds off the pace, and scaling to those
 * would flatten the stints the chart exists to show. Laps above the bound run off the
 * top of the plot (`allowDataOverflow`).
 */
function paceDomain(laps) {
  const paces = laps
    .flatMap((lap) => [lap.pace_seconds, lap.call_seconds])
    .filter((pace) => pace != null)
    .sort((a, b) => a - b)
  if (paces.length === 0) return [0, 1]

  const p90 = paces[Math.floor((paces.length - 1) * 0.9)]
  const top = Math.min(paces.at(-1), p90 + 1.5)
  return [Math.floor(paces[0] - 0.4), Math.ceil(top + 0.4)]
}

/** Four or five evenly spaced whole seconds — `1:24.0` reads, `1:24.3` doesn't. */
function paceTicks([min, max]) {
  const step = Math.max(1, Math.ceil((max - min) / 4))
  const ticks = []
  for (let value = min; value <= max; value += step) ticks.push(value)
  return ticks
}

function PaceTooltip({ active, payload, theme }) {
  if (!active || !payload?.length) return null

  const row = payload[0].payload
  // Tyre age is knowable from the stop laps; the compound that produced it isn't.
  const age = `${row.tire_age} lap${row.tire_age === 1 ? '' : 's'} on this set`

  return (
    <div className={`${theme.tooltip} px-3 py-2 text-left`}>
      <p className="text-xs font-medium text-neutral-100">Lap {row.lap}</p>
      {row.lap_time_seconds != null && (
        <p className="mt-0.5 text-sm text-neutral-200 tabular-nums">
          {formatLapTime(row.lap_time_seconds, 3)}
        </p>
      )}
      {row.call_lap_time_seconds != null && (
        <p className="mt-0.5 text-sm text-[#FF6B61] tabular-nums">
          Your call {formatLapTime(row.call_lap_time_seconds, 3)}
        </p>
      )}
      <p className="mt-1 text-[0.7rem] text-neutral-400">{age}</p>
      {row.red_flag && <p className="mt-1 text-[0.7rem] text-red-400">Red flag stoppage — not plotted</p>}
      {row.is_pit_lap && !row.red_flag && (
        <p className="mt-1 text-[0.7rem] text-red-400">
          {theme.bridgePits ? 'Pit lap — left off the line' : 'Pit in/out lap — shown as a gap'}
        </p>
      )}
    </div>
  )
}

/**
 * Recorded lap times over a race, with the real pit stops marked on the lap axis.
 *
 * Plots `pace_seconds`, which is null on each stop's in-lap and out-lap: the pit-lane
 * loss would compress every other lap into a flat line. The line bridges those laps and
 * the stops are drawn as markers instead, which is also how a timing screen reads.
 *
 * @param {string} id       Unique per chart instance — scopes the fill gradient.
 * @param {Array} laps      Rows from `buildPaceSeries`.
 * @param {Array} stops     Actual stops, `[{ lap, duration_seconds }]` — no compound.
 * @param {string} theme    `story` (default) or `pitwall`.
 * @param {Array} callStops Lap numbers of the user's stops. When given, the rows'
 *                          `call_seconds` (from `addCallSeries`) draw as a red line on top.
 * @param {boolean} callDim The your-call line is from a result that's gone stale.
 */
export default function LapPaceChart({
  id,
  laps,
  stops,
  accent = '#ef4444',
  ariaLabel,
  theme: themeName = 'story',
  callStops,
  callDim = false,
}) {
  const theme = THEMES[themeName]
  const gradientId = `pace-fill-${id}`
  const yDomain = paceDomain(laps)

  return (
    <div className="h-full w-full" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={laps} margin={{ top: 22, right: 10, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accent} stopOpacity={0.34} />
              <stop offset="100%" stopColor={accent} stopOpacity={0} />
            </linearGradient>
          </defs>

          <CartesianGrid stroke={theme.grid} strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="lap"
            type="number"
            domain={['dataMin', 'dataMax']}
            ticks={lapTicks(laps)}
            tick={{ fill: theme.axis, fontSize: 10 }}
            tickLine={false}
            axisLine={{ stroke: theme.grid }}
            interval="preserveStartEnd"
          />
          <YAxis
            domain={yDomain}
            allowDataOverflow
            ticks={paceTicks(yDomain)}
            tickFormatter={(value) => formatLapTime(value)}
            tick={{ fill: theme.axis, fontSize: 10 }}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <Tooltip
            content={<PaceTooltip theme={theme} />}
            cursor={{ stroke: theme.cursor, strokeDasharray: '3 3' }}
          />

          {/*
            An actual stop carries no compound, so it gets a neutral marker labelled with
            the one other thing the data does give us: the pit-lane time.
          */}
          {stops.map((stop) => (
            <ReferenceLine
              key={stop.stop}
              x={stop.lap}
              stroke={theme.stop}
              strokeOpacity={0.75}
              strokeDasharray="4 3"
              label={{
                value: `L${stop.lap} · ${stop.duration_seconds.toFixed(1)}s`,
                position: 'top',
                fill: theme.stopLabel,
                fontSize: 10,
                letterSpacing: '0.08em',
              }}
            />
          ))}

          {/*
            The stoppage lap: a gap in the line, marked solid so it doesn't read as missing
            data. Unlabelled, since it sits next to the stops either side of it; the
            caller's legend names it (RED_FLAG_COLOR).
          */}
          {laps
            .filter((row) => row.red_flag)
            .map((row) => (
              <ReferenceLine key={`red-${row.lap}`} x={row.lap} stroke={RED_FLAG_COLOR} strokeWidth={2} />
            ))}

          {callStops?.map((lap) => (
            <ReferenceLine
              key={`call-${lap}`}
              x={lap}
              stroke={CALL_COLOR}
              strokeOpacity={callDim ? 0.35 : 0.7}
              strokeDasharray="3 4"
            />
          ))}

          {/*
            Animation off: every scene is mounted from the start at opacity 0, so a
            mount animation would already have played by the time the scene scrolls in.
          */}
          <Area
            type="monotone"
            dataKey="pace_seconds"
            connectNulls={theme.bridgePits}
            stroke={accent}
            strokeWidth={theme.fill ? 2 : 1.6}
            fill={theme.fill ? `url(#${gradientId})` : 'none'}
            isAnimationActive={false}
            activeDot={{ r: 3, fill: accent, stroke: theme.dotStroke, strokeWidth: 1.5 }}
            dot={false}
          />
          {callStops && (
            <Area
              type="monotone"
              dataKey="call_seconds"
              connectNulls={false}
              stroke={CALL_COLOR}
              strokeOpacity={callDim ? 0.45 : 1}
              strokeWidth={2}
              fill="none"
              isAnimationActive={false}
              activeDot={{ r: 3, fill: CALL_COLOR, stroke: theme.dotStroke, strokeWidth: 1.5 }}
              dot={false}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
