/** A panel that holds its final place in the layout until its batch fills it in. */
export default function PlaceholderPanel({ label, className = '' }) {
  return (
    <section aria-label={label} className={`bg-panel px-6 py-5 ${className}`}>
      <h2 className="label-mono">{label}</h2>
      <p className="mt-3 font-mono text-xs text-muted">Coming in a later batch.</p>
    </section>
  )
}
