export const TABS = [
  { id: 'timing', label: 'Timing' },
  { id: 'strategy', label: 'Strategy' },
  { id: 'trace', label: 'Trace' },
]

/** The phone's bottom tab bar. Sits above the home indicator. */
export default function MobileTabs({ tab, onChange }) {
  return (
    <nav
      aria-label="Sections"
      className="grid grid-cols-3 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map(({ id, label }) => {
        const active = id === tab
        return (
          <button
            key={id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onChange(id)}
            className={`min-h-[52px] font-mono text-[11px] tracking-[0.1em] uppercase ${
              active ? 'text-text shadow-[inset_0_2px_0_var(--color-accent)]' : 'text-muted'
            }`}
          >
            {label}
          </button>
        )
      })}
    </nav>
  )
}
