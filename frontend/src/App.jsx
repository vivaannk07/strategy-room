import { lazy, Suspense } from 'react'
import PitWallPage from './pages/PitWallPage'

// `?story=true` keeps the original scroll-story landing reachable (wired to the real API),
// and `?mock=true` swaps in its pre-API copy fed by src/lib/mockRaceData.js with no network
// calls, for offline dev and demos. Both are lazy so they stay out of the default bundle.
const LandingPage = lazy(() => import('./pages/LandingPage'))
const MockLandingPage = lazy(() => import('./pages/MockLandingPage'))

const params = new URLSearchParams(window.location.search)
const LegacyPage =
  params.get('mock') === 'true' ? MockLandingPage : params.get('story') === 'true' ? LandingPage : null

export default function App() {
  if (!LegacyPage) return <PitWallPage />

  return (
    <Suspense fallback={<main className="min-h-screen bg-neutral-950" />}>
      <LegacyPage />
    </Suspense>
  )
}
