import { useState } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import ClassificationTower from '../components/pitwall/ClassificationTower'
import { Header, PhoneHeader } from '../components/pitwall/Header'
import MobileTabs from '../components/pitwall/MobileTabs'
import PlaceholderPanel from '../components/pitwall/PlaceholderPanel'
import RacePicker from '../components/pitwall/RacePicker'
import StrategyEditor from '../components/pitwall/StrategyEditor'
import RequestError from '../components/landing/RequestError'
import { fetchRaceDetail, fetchRaces, isRetryable } from '../lib/api'
import { initialStops } from '../lib/raceData'
import { useApiResource } from '../lib/useApiResource'
import { useMedia } from '../lib/useMedia'

// Loaders for `useApiResource`, at module scope so they're stable.
const loadRaces = (_params, signal) => fetchRaces({ signal })
const loadRaceDetail = ({ season, round }, signal) => fetchRaceDetail({ season, round, signal })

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
 * and (in later batches) the trace, timing and simulation panels.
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
    edited.key === strategyKey ? edited.stops : driver ? initialStops(driver, race.total_laps) : []
  const setStops = (next) => setEdited({ key: strategyKey, stops: next })

  // ponytail: always dry until the RUN batch turns a 409 into 'mixed'.
  const conditions = 'dry'

  const [pickerOpen, setPickerOpen] = useState(false)
  const [tab, setTab] = useState('strategy')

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
          <PlaceholderPanel label="Sim · 500 runs" className="border border-line px-3! py-3!" />
        </div>
      ),
      trace: (
        <div className="flex flex-col gap-px bg-line">
          <PlaceholderPanel label="Lap time trace" className="min-h-[200px] px-4!" />
          <PlaceholderPanel label="Position by lap" className="min-h-[140px] px-4!" />
          <PlaceholderPanel label="Track map" className="min-h-[240px] px-4!" />
          <PlaceholderPanel label="Race control" className="min-h-[160px] px-4!" />
          <PlaceholderPanel label="Lap timing" className="min-h-[140px] px-4!" />
        </div>
      ),
    }

    return (
      <MotionConfig reducedMotion="user">
        <div className="safe-px flex h-dvh flex-col bg-bg font-display text-text">
          <PhoneHeader {...headerProps} />
          <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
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
            <PlaceholderPanel label="Lap time trace" className="min-h-[260px]" />
            <div className="flex flex-wrap gap-px">
              <PlaceholderPanel label="Track map" className="min-h-[300px] flex-[3_1_380px]" />
              <PlaceholderPanel label="Race control" className="min-h-[300px] flex-[2_1_260px]" />
            </div>
            <PlaceholderPanel label="Lap timing" className="min-h-[140px]" />
          </div>

          <PlaceholderPanel
            label="Sim output · 500 runs"
            className="min-h-[400px] md:col-span-2 lg:col-span-1"
          />
        </main>
        {picker}
      </div>
    </MotionConfig>
  )
}
