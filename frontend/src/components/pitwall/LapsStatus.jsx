import RequestError from '../landing/RequestError'
import { isRetryable } from '../../lib/api'

/**
 * Loading, error and no-data states for the panels fed by the driver's laps. Renders
 * `children(rows)` once there are rows to show.
 */
export default function LapsStatus({ laps, children }) {
  if (laps.status === 'error') {
    return (
      <RequestError
        className="py-3"
        message={laps.error.message}
        onRetry={isRetryable(laps.error) ? laps.retry : undefined}
      />
    )
  }
  if (laps.status !== 'ready') {
    return <p className="mt-3 font-mono text-xs text-muted">Loading laps…</p>
  }
  if (laps.data.length === 0) {
    return (
      <p className="mt-3 font-mono text-xs text-muted">
        No lap timing is published for this driver in this race.
      </p>
    )
  }
  return children(laps.data)
}
