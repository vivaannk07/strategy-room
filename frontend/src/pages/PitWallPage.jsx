import { useRef, useState } from 'react'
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
import { fetchDriverLaps, fetchRaceDetail, fetchRaces, isRetryable, runSimulation } from '../lib/api'
import { MONTE_CARLO_RUNS, initialStops, toStrategy } from '../lib/raceData'
import { useApiResource } from '../lib/useApiResource'
import { useMedia } from '../lib/useMedia'

// Loaders for `useApiResource`, at module scope so they're stable.
const loadRaces = (_params, signal) => fetchRaces({ signal })
const loadRaceDetail = ({ season, round }, signal) => fetchRaceDetail({ season, round, signal })
const loadSimulation = (request, signal) => runSimulation({ ...request, signal })
const loadDriverLaps = ({ season, round, driverId }, signal) =>
  fetchDriverLaps({ season, round, driverId, signal })

const PHONE_QUERY = '(max-width: 767.98px)'

/** What a panel shows while the race list or race detail isn't ready yet. */
function Pending({ races, raceDetail }) {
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
      {raceDetail.status === 'loading'
        ? "Loading race… the first time a race is opened it's fetched from Jolpica, so this can take a while."
        : 'Loading races…'}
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
  const strategyKey = race && driver ? `${race.season}/${race.round}/${driver.driver_id}` : null
  const [edited, setEdited] = useState({ key: null, stops: [] })
  const stops =
    edited.key === strategyKey ? edited.stops : driver ? initialStops(driver, race) : []
  const setStops = (next) => setEdited({ key: strategyKey, stops: next })

  // The simulation only runs on RUN. `run` is the request that was sent plus the race and
  // driver it was for, so a result can still be read once the editor has moved on.
  const currentRequest =
    race && driver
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

  // The last result stays on screen through later runs and edits. Kept by adjusting state
  // during render, React's pattern for remembering a previous value without an effect.
  const [shown, setShown] = useState(null)
  if (simulation.status === 'ready' && shown?.data !== simulation.data) {
    setShown({ data: simulation.data, run })
  }

  const sameRequest = (a, b) => a != null && b != null && JSON.stringify(a) === JSON.stringify(b)
  // An error belongs to the race it was for; picking another race clears it.
  const error =
    simulation.status === 'error' &&
    run.request.season === race?.season &&
    run.request.round === race?.round
      ? simulation.error
      : null
  const conditions = error?.code === 'unsupported_conditions' ? 'mixed' : 'dry'
  const driverLaps = useApiResource(
    race && driver && { season: race.season, round: race.round, driverId: driver.driver_id },
    loadDriverLaps,
  )
  // Race control reads neutralised laps off the last result, stale or not, as long as it
  // was for this race — they're a property of the race, not of the driver or the stops.
  const raceResult =
    shown && shown.data.season === race?.season && shown.data.round === race?.round
      ? shown.data
      : null

  // The trace overlay needs the result to be for this driver too.
  const driverResult = raceResult && shown.data.driver_id === driver?.driver_id ? shown : null

  const sim = {
    shown,
    running: simulation.status === 'loading',
    stale: shown != null && !sameRequest(shown.run.request, currentRequest),
    error,
    retry: simulation.retry,
  }

  const runSim = () => {
    if (!currentRequest) return
    // Pressing RUN on an unchanged strategy re-runs it rather than doing nothing.
    if (sameRequest(run?.request, currentRequest)) simulation.retry()
    else setRun({ request: currentRequest, race, driver })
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

  const tower = race ? (
    <ClassificationTower
      race={race}
      selectedDriverId={driver?.driver_id}
      onSelectDriver={selectDriver}
    />
  ) : (
    pending
  )

  const strategy = (compact) =>
    race && driver ? (
      <StrategyEditor
        race={race}
        driver={driver}
        stops={stops}
        onChange={setStops}
        compact={compact}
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
    run: { onRun: runSim, running: sim.running, disabled: !currentRequest || conditions === 'mixed' },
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
              <LapTimeTrace race={race} driver={driver} laps={driverLaps} call={driverResult} stale={sim.stale} />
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
                <LapTimeTrace race={race} driver={driver} laps={driverLaps} call={driverResult} stale={sim.stale} />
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
              <div className="bg-panel">{pending}</div>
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
