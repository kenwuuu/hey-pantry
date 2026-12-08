import { useEffect, useMemo, useRef, useState } from 'react'
import type { EventKind, SystemEvent } from '../../contracts/events'
import { app, useApp } from '../../state/store'
import { fmt } from '../common/theme'

const KIND_COLOR: Record<EventKind, string> = {
  coord: 'text-fg-mute',
  transition: 'text-cyan',
  command: 'text-teal',
  tracking: 'text-slate',
  calibration: 'text-violet',
  system: 'text-fg-dim',
  error: 'text-rose',
}

const LEVEL_COLOR = { debug: 'text-fg-mute', info: 'text-fg', warn: 'text-amber', error: 'text-rose' }

export function EventLog({ dense = false, kinds }: { dense?: boolean; kinds?: EventKind[] }) {
  const events = useApp((s) => s.events)
  const filter = useApp((s) => s.eventFilter)
  const [query, setQuery] = useState('')
  const [follow, setFollow] = useState(true)
  const scroller = useRef<HTMLDivElement>(null)

  const visible = useMemo(() => {
    const q = query.toLowerCase()
    return events.filter(
      (e) =>
        filter[e.kind] &&
        (!kinds || kinds.includes(e.kind)) &&
        (!q || e.message.toLowerCase().includes(q) || e.source.includes(q) || JSON.stringify(e.data ?? {}).toLowerCase().includes(q)),
    )
  }, [events, filter, query, kinds])

  useEffect(() => {
    if (follow && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [visible, follow])

  const counts = useMemo(() => {
    const c: Partial<Record<EventKind, number>> = {}
    for (const e of events) c[e.kind] = (c[e.kind] ?? 0) + 1
    return c
  }, [events])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-x-0.5 gap-y-1 border-b border-line px-2 py-1">
        {(Object.keys(filter) as EventKind[])
          .filter((k) => !kinds || kinds.includes(k))
          .map((k) => (
            <button
              key={k}
              onClick={() => app.set((s) => ({ eventFilter: { ...s.eventFilter, [k]: !s.eventFilter[k] } }))}
              className={`px-1.5 py-[1px] font-mono text-[10.5px] uppercase tracking-wider ${filter[k] ? KIND_COLOR[k] : 'text-fg-mute/50 line-through'}`}
            >
              {k}
              <span className="ml-0.5 text-fg-mute">{counts[k] ?? 0}</span>
            </button>
          ))}
        <div className="flex-1" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="filter…"
          className="w-24 border border-line bg-ink-900 px-1.5 py-[1px] font-mono text-[11px] text-fg outline-none placeholder:text-fg-mute focus:border-cyan/50"
        />
        <button onClick={() => setFollow((f) => !f)} className={`px-1.5 font-mono text-[10.5px] uppercase ${follow ? 'text-cyan' : 'text-fg-mute'}`} title="Auto-scroll to newest">
          ⤓ tail
        </button>
      </div>
      <div
        ref={scroller}
        onWheel={() => {
          const el = scroller.current
          if (el) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 8)
        }}
        className="min-h-0 flex-1 overflow-y-auto font-mono text-[11.5px] leading-[16px]"
      >
        {visible.slice(-400).map((e) => (
          <EventRow key={e.id} e={e} dense={dense} />
        ))}
        {!visible.length && <div className="px-2 py-3 text-fg-mute">no events</div>}
      </div>
    </div>
  )
}

function EventRow({ e, dense }: { e: SystemEvent; dense: boolean }) {
  const data = e.data ? Object.entries(e.data).filter(([k]) => !(dense && (k === 'x' || k === 'y'))) : []
  return (
    <div className="flex gap-2 px-2 hover:bg-ink-800">
      <span className="tnum shrink-0 text-fg-mute">{fmt.clock(e.t)}</span>
      <span className={`w-[68px] shrink-0 uppercase ${KIND_COLOR[e.kind]}`}>{e.kind}</span>
      <span className="w-[74px] shrink-0 truncate text-fg-mute">{e.source}</span>
      <span className={`min-w-0 flex-1 truncate ${LEVEL_COLOR[e.level]}`} title={e.message}>
        {e.message}
        {data.length > 0 && (
          <span className="ml-2 text-fg-mute">
            {data.map(([k, v]) => (
              <span key={k} className="mr-2">
                {k}=<span className="text-fg-dim">{String(v)}</span>
              </span>
            ))}
          </span>
        )}
      </span>
    </div>
  )
}
