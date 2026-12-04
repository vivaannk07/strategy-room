import { lazy, Suspense } from 'react'
import PitWallPage from './pages/PitWallPage'

// `?mock=true` swaps in the original scroll-story landing, fed by src/lib/mockRaceData.js
// with no network calls, for offline dev and demos. Lazy so it stays out of the default bundle.
const MockLandingPage = lazy(() => import('./pages/MockLandingPage'))

const isMock = new URLSearchParams(window.location.search).get('mock') === 'true'

export default function App() {
  if (!isMock) return <PitWallPage />

  return (
    <Suspense fallback={<main className="min-h-screen bg-neutral-950" />}>
      <MockLandingPage />
    </Suspense>
  )
}
