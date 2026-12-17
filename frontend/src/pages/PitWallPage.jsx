import { useRef, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import ClassificationTower from '../components/pitwall/ClassificationTower'
import { Header, PhoneHeader } from '../components/pitwall/Header'
import MobileTabs from '../components/pitwall/MobileTabs'
import LapTimeTrace from '../components/pitwall/LapTimeTrace'
import LapTimingGrid from '../components/pitwall/LapTimingGrid'
import TrackPanel from '../components/pitwall/TrackPanel'
import RaceControl from '../components/pitwall/RaceControl'
import RacePicker from '../components/pitwall/RacePicker'
import SimOutput, { SimSummaryCard } from '../components/pitwall/SimOutput'
import StrategyEditor from '../components/pitwall/StrategyEditor'
import RequestError from '../components/landing/RequestError'
import {
  fetchDriverLaps,
  fetchRaceDetail,
  fetchRaces,
  isRetryable,
  runSimulation,
  slowRequests,
} from '../lib/api'
import { MONTE_CARLO_RUNS, initialStops, noLapDataReason, raceIsWet, toStrategy } from '../lib/raceData'
import { useApiResource } from '../lib/useApiResource'
import { useMedia } from '../lib/useMedia'

// Loaders for `useApiResource`, at module scope so they're stable.
const loadRaces = (_params, signal) => fetchRaces({ signal })
const loadRaceDetail = ({ season, round }, signal) => fetchRaceDetail({ season, round, signal })
const loadSimulation = (request, signal) => runSimulation({ ...request, signal })
const loadDriverLaps = ({ season, round, driverId }, signal) =>
  fetchDriverLaps({ season, round, driverId, signal })

const PHONE_QUERY = '(max-width: 767.98px)'

/** Which race + driver a simulate request is for: results and errors are kept per key. */
const keyOf = ({ season, round, driverId }) => `${season}/${round}/${driverId}`
const sameRequest = (a, b) => a != null && b != null && JSON.stringify(a) === JSON.stringify(b)

/** Shown while any request has been pending over 4s: a free host may be asleep. */
function WakeNotice() {
  const slow = useSyncExternalStore(slowRequests.subscribe, slowRequests.getSnapshot)
  if (!slow) return null
  return (
    <p
      role="status"
      className="border-b border-line bg-panel-2 px-4 py-2 font-mono text-xs text-yellow"
    >
      Waking up the server, the first load can take up to a minute.
    </p>
  )
}

/**
 * What a panel shows while the race list or race detail isn't ready yet. Several panels
 * wait on the same request, so only one per screen says so: the rest are `quiet`.
 */
function Pending({ races, raceDetail, quiet = false }) {
  // Loading text or an error, only once per screen.
  if (quiet) return null
  const failed = races.status === 'error' ? races : raceDetail.status === 'error' ? raceDetail : null
  if (failed) {
    return (
      <RequestError
        className="px-4 py-6"
        message={failed.error.message}
        onRetry={isRetryable(failed.error) ? failed.retry : undefined}
      />
    )
  }
  if (races.status === 'ready' && races.data.length === 0) {
    return <p className="px-4 py-6 text-sm text-muted">No races are cached yet.</p>
  }
  return (
    <p className="px-4 py-6 text-sm text-muted">
      {raceDetail.status === 'loading' ? 'Loading race…' : 'Loading races…'}
    </p>
  )
}

/**
 * The Pit Wall: one screen with the race's classification, the selected driver's strategy
 * and its simulation, the recorded lap trace and timing, the track map and race control.
 *
 * Opens on the most recent cached race and its winner so the wall is never empty.
 */
export default function PitWallPage() {
  const isPhone = useMedia(PHONE_QUERY)

  const races = useApiResource({}, loadRaces)
  const [pickedRace, setPickedRace] = useState(null)
  const summary = pickedRace ?? (races.status === 'ready' ? races.data[0] : null) ?? null

  const raceDetail = useApiResource(
    summary && { season: summary.season, round: summary.round },
    loadRaceDetail,
  )
  const race = raceDetail.status === 'ready' ? raceDetail.data : null

  const [pickedDriverId, setPickedDriverId] = useState(null)
  const winner =
    race?.drivers.find((d) => d.actual_finish_position === 1) ?? race?.drivers[0] ?? null
  const driver = race?.drivers.find((d) => d.driver_id === pickedDriverId) ?? winner

  // The edited stops belong to one race + driver. Picking another starts again from that
  // driver's real stops — derived here rather than reset in an effect.
  const strategyKey =
    race && driver ? keyOf({ season: race.season, round: race.round, driverId: driver.driver_id }) : null
  const [edited, setEdited] = useState({ key: null, stops: [] })
  const stops =
    edited.key === strategyKey ? edited.stops : driver ? initialStops(driver, race) : []
  const setStops = (next) => setEdited({ key: strategyKey, stops: next })

  const driverLaps = useApiResource(
    race && driver && { season: race.season, round: race.round, driverId: driver.driver_id },
    loadDriverLaps,
  )
  // A car out before lap 2, or with no recorded laps, has nothing to simulate.
  const noLapData = driver
    ? noLapDataReason(driver, driverLaps.status === 'ready' ? driverLaps.data : null)
    : null

  // The simulation only runs on RUN. `run` is the request that was sent plus the race and
  // driver it was for, so a result can still be read once the editor has moved on.
  const currentRequest =
    race && driver && !noLapData
      ? {
          season: race.season,
          round: race.round,
          driverId: driver.driver_id,
          strategy: toStrategy(stops),
          numSimulations: MONTE_CARLO_RUNS,
        }
      : null
  const [run, setRun] = useState(null)
  const simulation = useApiResource(run?.request ?? null, loadSimulation)

  // Every settled run, kept per race + driver: `{ shown: { data, run }, failed: { error,
  // request } }`. Switching drivers shows that driver's own last result, and an error only
  // shows while the editor still holds the strategy that caused it. Recorded by adjusting
  // state during render, React's pattern for remembering a previous value without an effect.
  const [results, setResults] = useState({})
  const runKey = run && keyOf(run.request)
  const settledEntry = runKey ? results[runKey] : null
  if (simulation.status === 'ready' && settledEntry?.shown?.data !== simulation.data) {
    setResults({ ...results, [runKey]: { shown: { data: simulation.data, run }, failed: null } })
  }
  if (simulation.status === 'error' && settledEntry?.failed?.error !== simulation.error) {
    setResults({
      ...results,
      [runKey]: { ...settledEntry, failed: { error: simulation.error, request: run.request } },
    })
  }

  const entry = strategyKey ? results[strategyKey] : null
  const shown = entry?.shown ?? null
  const raceKey = race ? `${race.season}/${race.round}/` : null
  const raceEntries = raceKey
    ? Object.entries(results).filter(([key]) => key.startsWith(raceKey)).map(([, value]) => value)
    : []
  // A wet race is a property of the race: the race list and detail say so before any run
  // (the list first, so the chip is right while the detail loads), and a 409 still blocks
  // RUN for every driver in a race the API didn't flag.
  const wetError = raceEntries.find((e) => e.failed?.error.code === 'unsupported_conditions')
    ?.failed.error
  const wet = raceIsWet(race) || raceIsWet(summary) || wetError != null
  const error =
    (entry?.failed && sameRequest(entry.failed.request, currentRequest) ? entry.failed.error : null) ??
    wetError ??
    (wet ? { code: 'unsupported_conditions', message: '' } : null)
  const conditions = wet ? 'mixed' : 'dry'
  // Race control reads neutralised laps off any result for this race, stale or not —
  // they're a property of the race, not of the driver or the stops.
  const raceResult = shown?.data ?? raceEntries.find((e) => e.shown)?.shown.data ?? null

  const running = simulation.status === 'loading' && runKey === strategyKey

  const runSim = () => {
    if (!currentRequest || wet) return
    // Pressing RUN on an unchanged strategy re-runs it rather than doing nothing.
    if (sameRequest(run?.request, currentRequest)) simulation.retry()
    else setRun({ request: currentRequest, race, driver })
  }

  const sim = {
    shown,
    running,
    stale: shown != null && !sameRequest(shown.run.request, currentRequest),
    error,
    noLapData,
    // False while there's no race and driver to run yet (loading, or the list failed).
    ready: race != null && driver != null,
    // Re-sends the editor's strategy, which is the one the shown error is for.
    retry: runSim,
  }

  const [pickerOpen, setPickerOpen] = useState(false)
  const [tab, setTabState] = useState('strategy')
  const phoneMain = useRef(null)
  const setTab = (next) => {
    setTabState(next)
    phoneMain.current?.scrollTo(0, 0)
  }

  const selectRace = (next) => {
    setPickedRace(next)
    setPickedDriverId(null)
    setPickerOpen(false)
  }
  const selectDriver = (driverId) => {
    setPickedDriverId(driverId)
    if (isPhone) setTab('strategy')
  }

  const pending = <Pending races={races} raceDetail={raceDetail} />
  const quietPending = <Pending races={races} raceDetail={raceDetail} quiet />

  const tower = race ? (
    <ClassificationTower
      race={race}
      selectedDriverId={driver?.driver_id}
      onSelectDriver={selectDriver}
    />
  ) : isPhone ? (
    pending
  ) : (
    quietPending
  )

  const strategy = (compact) =>
    race && driver ? (
      <StrategyEditor
        race={race}
        driver={driver}
        stops={stops}
        onChange={setStops}
        compact={compact}
        noLapData={noLapData}
        onChangeDriver={() => setTab('timing')}
      />
    ) : race ? (
      <p className="text-sm text-muted">No drivers are recorded for this race.</p>
    ) : (
      pending
    )

  const headerProps = {
    race: summary,
    totalLaps: race?.total_laps ?? null,
    conditions,
    onChangeRace: () => setPickerOpen(true),
    // RUN waits for any run in flight, whoever it's for: a second run would abort the first.
    run: {
      onRun: runSim,
      running: simulation.status === 'loading',
      disabled: !currentRequest || conditions === 'mixed',
    },
  }

  const picker = (
    <RacePicker
      open={pickerOpen}
      onClose={() => setPickerOpen(false)}
      races={races}
      selectedRace={summary}
      onSelectRace={selectRace}
    />
  )

  if (isPhone) {
    const tabs = {
      timing: (
        <section aria-label="Classification" className="py-3">
          <h2 className="label-mono px-4 pb-2">Classification · pick a driver</h2>
          {tower}
        </section>
      ),
      strategy: (
        <div className="flex flex-col gap-3.5 px-4 py-3.5">
          <section aria-label="Strategy">{strategy(true)}</section>
          <SimSummaryCard
            sim={sim}
            onChangeRace={() => setPickerOpen(true)}
            onFullReadout={() => setTab('trace')}
          />
        </div>
      ),
      trace: (
        <div className="flex flex-col gap-px bg-line">
          <SimOutput sim={sim} onChangeRace={() => setPickerOpen(true)} className="px-4!" />
          {race && driver ? (
            <>
              <LapTimeTrace race={race} driver={driver} laps={driverLaps} call={shown} stale={sim.stale} />
              <TrackPanel race={race} />
              <RaceControl race={race} driver={driver} result={raceResult} />
              <LapTimingGrid race={race} driver={driver} laps={driverLaps} />
            </>
          ) : (
            <div className="bg-panel">{pending}</div>
          )}
        </div>
      ),
    }

    return (
      <MotionConfig reducedMotion="user">
        <div className="safe-px flex h-dvh flex-col bg-bg font-display text-text">
          <PhoneHeader {...headerProps} />
          <WakeNotice />
          <main ref={phoneMain} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={tab}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
              >
                {tabs[tab]}
              </motion.div>
            </AnimatePresence>
          </main>
          <MobileTabs tab={tab} onChange={setTab} />
          {picker}
        </div>
      </MotionConfig>
    )
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="safe-px flex min-h-dvh flex-col bg-bg font-display text-text">
        <Header {...headerProps} />
        <WakeNotice />
        <main className="grid flex-1 gap-px bg-line md:grid-cols-[minmax(240px,300px)_minmax(0,1fr)] lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)_minmax(300px,380px)]">
          <section aria-label="Classification" className="bg-panel py-4">
            <h2 className="label-mono px-4 pb-2.5">Classification · pick a driver</h2>
            {tower}
          </section>

          <div className="flex min-w-0 flex-col gap-px">
            <section aria-label="Strategy" className="bg-panel px-6 py-5">
              {strategy(false)}
            </section>
            {race && driver ? (
              <>
                <LapTimeTrace race={race} driver={driver} laps={driverLaps} call={shown} stale={sim.stale} />
                <div className="flex flex-wrap gap-px">
                  <TrackPanel race={race} className="min-w-0 flex-[3_1_300px]" />
                  <RaceControl
                    race={race}
                    driver={driver}
                    result={raceResult}
                    className="flex-[2_1_240px]"
                  />
                </div>
                <LapTimingGrid race={race} driver={driver} laps={driverLaps} />
              </>
            ) : (
              <div className="bg-panel">{quietPending}</div>
            )}
          </div>

          <SimOutput
            sim={sim}
            onChangeRace={() => setPickerOpen(true)}
            className="md:col-span-2 lg:col-span-1"
          />
        </main>
        {picker}
      </div>
    </MotionConfig>
  )
}
