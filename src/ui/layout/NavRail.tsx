import type { ReactNode } from 'react'
import { isMotorizedProjector } from '../../spatial/projector'
import { app, useApp, type ModuleId } from '../../state/store'
import { Dot } from '../common/primitives'

const I = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 20 20" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.4">
    {children}
  </svg>
)

export const MODULES: { id: ModuleId; code: string; label: string; icon: ReactNode; group: string }[] = [
  { id: 'twin', code: '01', label: 'Twin', group: 'spatial', icon: <I><path d="M3 7l7-4 7 4v7l-7 4-7-4z" /><path d="M3 7l7 4 7-4M10 11v7" /></I> },
  { id: 'vision', code: '02', label: 'Vision', group: 'cv', icon: <I><rect x="2.5" y="5" width="15" height="10" /><rect x="7" y="7" width="5" height="7" strokeDasharray="1.5 1" /><circle cx="15" cy="7.2" r=".6" /></I> },
  { id: 'proximity', code: '03', label: 'Proximity', group: 'spatial', icon: <I><circle cx="7" cy="13" r="1.5" /><path d="M7 13L15 5M7 13l9 1" /><circle cx="7" cy="13" r="5.5" strokeDasharray="1.5 1.5" /></I> },
  { id: 'projection', code: '04', label: 'Projection', group: 'optics', icon: <I><rect x="3" y="3" width="4" height="3" /><path d="M7 4.5L17 8v8L7 6" /><path d="M17 8v8" /></I> },
  { id: 'voice', code: '05', label: 'Voice', group: 'io', icon: <I><rect x="8" y="3" width="4" height="9" rx="2" /><path d="M5 10a5 5 0 0010 0M10 15v3" /></I> },
  { id: 'inventory', code: '06', label: 'Inventory', group: 'io', icon: <I><rect x="3" y="3" width="14" height="14" /><path d="M3 8h14M3 13h14M10 3v14" /></I> },
  { id: 'health', code: '07', label: 'Health', group: 'sys', icon: <I><path d="M2 10h4l2-5 3 10 2-5h5" /></I> },
  { id: 'kitchen', code: '08', label: 'Kitchen', group: 'sys', icon: <I><rect x="3" y="3" width="14" height="5" /><rect x="3" y="11" width="6" height="6" /><rect x="11" y="11" width="6" height="6" /><path d="M7 5.5h1M12 5.5h1M5 13v2M15 13v2" /></I> },
  { id: 'calibration', code: '09', label: 'Calibrate', group: 'sys', icon: <I><circle cx="10" cy="10" r="6" /><path d="M10 2v4M10 14v4M2 10h4M14 10h4" /><circle cx="10" cy="10" r="1" /></I> },
]

export function NavRail() {
  const module = useApp((s) => s.module)
  const health = useApp((s) => s.frame?.health ?? null)
  const kind = useApp((s) => s.providerKind)
  const flagged = (id: ModuleId): 'online' | 'degraded' | 'offline' | null => {
    if (!health) return null
    if (id === 'vision') return health.camera.state === 'online' ? null : health.camera.state
    if (id === 'projection') return health.projector.state === 'online' ? null : health.projector.state
    if (id === 'health') {
      const s = [health.camera.state, health.projector.state, health.hue.state]
      return s.includes('offline') ? 'offline' : s.includes('degraded') ? 'degraded' : null
    }
    return null
  }
  return (
    <nav className="flex min-h-0 flex-col border-r border-line bg-ink-900">
      <div className="flex items-center gap-2.5 border-b border-line px-4 py-3.5">
        <svg viewBox="0 0 20 20" className="h-6 w-6 text-cyan" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="10" cy="10" r="7.5" />
          <circle cx="10" cy="10" r="2.5" fill="currentColor" />
        </svg>
        <div>
          <div className="text-[14px] font-semibold tracking-wide text-fg">HEY PANTRY</div>
          <div className="font-mono text-[10px] tracking-[0.14em] text-fg-mute">SPATIAL · {kind === 'simulation' ? 'SIM' : 'LIVE'}</div>
        </div>
      </div>
      <div className="px-4 pb-1.5 pt-4 font-mono text-[10px] uppercase tracking-[0.2em] text-fg-mute">Modules</div>
      <div className="px-2">
        {MODULES.map((m) => {
          const active = module === m.id
          const flag = flagged(m.id)
          return (
            <button
              key={m.id}
              onClick={() => app.setModule(m.id)}
              className={`relative flex w-full items-center gap-3 rounded-[3px] px-2.5 py-[9px] text-left ${active ? 'bg-cyan/12 text-cyan' : 'text-fg-dim hover:bg-ink-800 hover:text-fg'}`}
            >
              {active && <span className="absolute inset-y-1 left-0 w-[2px] rounded bg-cyan" />}
              <span className="shrink-0">{m.icon}</span>
              <span className="flex-1 text-[13.5px]">{m.label}</span>
              {flag && <Dot state={flag} />}
              <span className="font-mono text-[10.5px] text-fg-mute">{m.code}</span>
            </button>
          )
        })}
        <a href="/counter" className="flex items-center gap-3 rounded-[3px] px-2.5 py-[9px] text-fg-dim hover:bg-ink-800 hover:text-fg">
          <I><rect x="3" y="5" width="14" height="10" rx="1" /><path d="M7 5l1-2h4l1 2" /><circle cx="10" cy="10" r="3" /></I>
          <span className="flex-1 text-[13.5px]">Counter scan</span>
        </a>
      </div>
      <ProjectionLockCard />
      <div className="flex-1" />
      <a href="/voice-viz.html" target="_blank" rel="noreferrer" className="mx-2 mb-2 flex items-center gap-3 rounded-[3px] px-2.5 py-[9px] text-fg-dim hover:bg-ink-800 hover:text-fg">
        <I><path d="M2 10h2M5 7v6M8 4v12M11 6v8M14 8v4M17 10h1" /></I>
        <span className="flex-1 text-[13.5px]">Voice visualizers</span>
        <span className="font-mono text-[10.5px] text-fg-mute">↗</span>
      </a>
      <ErrorCount />
    </nav>
  )
}

/** Always-visible summary of the core loop: where content is projected, and why. */
function ProjectionLockCard() {
  const sel = useApp((s) => s.frame?.selection ?? null)
  const proj = useApp((s) => s.frame?.projector ?? null)
  const dist = useApp((s) => s.frame?.proximity.find((p) => p.surfaceId === s.frame?.selection.activeId)?.distanceM ?? NaN)
  const dwellMs = useApp((s) => s.config.selection.dwellMs)
  const motorized = useApp((s) => isMotorizedProjector(s.config.projector))
  const state = !sel ? '—' : sel.pinnedId ? 'PINNED' : sel.phase === 'dwell' ? 'DWELL' : proj?.slewing ? 'SLEWING' : 'FOLLOWING'
  return (
    <div className="mx-3 mt-4 rounded-[3px] border border-line-strong bg-ink-850 px-3.5 py-3">
      <div className="flex items-center gap-2 whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.12em] text-fg-mute">
        <span>Projection lock</span>
        <div className="flex-1" />
        <span className={state === 'DWELL' || state === 'SLEWING' ? 'text-amber' : state === 'PINNED' ? 'text-amber' : 'text-teal'}>{state}</span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="font-mono text-[24px] leading-none text-fg">{sel?.activeId ?? '∅'}</span>
        <span className="tnum font-mono text-[12px] text-fg-dim">{Number.isFinite(dist) ? `${dist.toFixed(2)} m` : ''}</span>
        <div className="flex-1" />
        <span className="font-mono text-[11px] text-fg-mute">{proj?.shutterOpen ? 'ON AIR' : motorized ? 'SHUTTER' : 'IDLE'}</span>
      </div>
      <div className="mt-1 flex items-center gap-2 font-mono text-[10.5px] text-fg-mute">
        <span>{sel?.phase === 'dwell' ? `dwell → ${sel.candidateId} ${Math.round(sel.dwellMs)}/${dwellMs} ms` : `dwell ${dwellMs} ms · settled`}</span>
      </div>
      <div className="mt-1.5 h-[3px] rounded-full bg-ink-700">
        <div className="h-full rounded-full bg-cyan" style={{ width: `${sel?.phase === 'dwell' ? Math.min(100, (sel.dwellMs / dwellMs) * 100) : proj?.shutterOpen ? 100 : 0}%`, background: sel?.phase === 'dwell' ? 'var(--color-amber)' : undefined }} />
      </div>
    </div>
  )
}

function ErrorCount() {
  const errors = useApp((s) => s.events.filter((e) => e.level === 'error').length)
  return (
    <button onClick={() => app.setModule('health')} className="flex items-center gap-2 border-t border-line px-4 py-2.5 text-left font-mono text-[11px] text-fg-mute hover:text-fg-dim">
      <span className={`inline-block h-[7px] w-[7px] rounded-full ${errors ? 'bg-rose' : 'bg-teal'}`} />
      {errors ? `${errors} error events` : 'no errors'}
    </button>
  )
}
