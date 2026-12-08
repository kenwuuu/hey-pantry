import { useState, type ReactNode } from 'react'
import type { HistoryColumn } from '../../state/history'
import { useApp } from '../../state/store'
import { Prov } from '../common/primitives'
import { TimeSeries, type SeriesSpec, type TimeSeriesProps } from '../common/TimeSeries'
import { C, fmt, surfaceColor } from '../common/theme'
import { useLatest } from '../common/useLatest'
import { EventLog } from './EventLog'

type Tab = 'position' | 'vision' | 'optics'

/** Persistent live telemetry deck: three trace cards for the selected group + the event stream. */
export function BottomDeck() {
  const [tab, setTab] = useState<Tab>('position')
  const f = useApp((s) => s.frame)
  const cfg = useApp((s) => s.config)
  const sim = useApp((s) => s.providerKind === 'simulation')
  const truth = (col: HistoryColumn): SeriesSpec[] => (sim ? [{ col, color: C.violet, label: 'SIM', style: 'dashed', width: 1 }] : [])

  const cards: Record<Tab, CardProps[]> = {
    position: [
      { title: 'X position (m)', cols: ['estX'], fmtV: (v) => `${fmt.m(v.estX)} m`, color: C.teal, chart: { range: [0, cfg.room.width], decimals: 1, series: [...truth('truthX'), { col: 'rawX', color: C.cyan, label: 'raw', style: 'dots' }, { col: 'estX', color: C.teal, label: 'EST', width: 1.75 }] } },
      { title: 'Y position (m)', cols: ['estY'], fmtV: (v) => `${fmt.m(v.estY)} m`, color: C.teal, chart: { range: [0, cfg.room.depth], decimals: 1, series: [...truth('truthY'), { col: 'rawY', color: C.cyan, label: 'raw', style: 'dots' }, { col: 'estY', color: C.teal, label: 'EST', width: 1.75 }] } },
      { title: 'Surface distance', cols: ['activeDist'], fmtV: (v) => `${fmt.m(v.activeDist)} m`, color: C.cyan, strip: true, chart: { range: [0, cfg.selection.maxDistanceM], decimals: 1, series: [{ col: 'activeDist', color: C.cyan, label: 'd', width: 1.75, fill: true }] } },
    ],
    vision: [
      { title: 'Camera frame rate', cols: ['fps'], fmtV: (v) => `${fmt.i(v.fps)} fps`, color: C.cyan, chart: { range: [0, cfg.camera.nominalFps * 1.2], decimals: 0, refs: [{ value: cfg.camera.nominalFps, color: C.mute }], series: [{ col: 'fps', color: C.cyan, label: 'fps', width: 1.75, fill: true }] } },
      { title: 'Inference / end-to-end', cols: ['inferenceMs', 'pipelineMs'], fmtV: (v) => `${fmt.n(v.inferenceMs)} / ${fmt.n(v.pipelineMs)} ms`, color: C.amber, chart: { range: 'auto', minSpan: 20, decimals: 0, refs: [{ value: 1000 / cfg.camera.nominalFps, color: C.amber, label: 'budget' }], series: [{ col: 'pipelineMs', color: C.teal, label: 'e2e', width: 1.5 }, { col: 'inferenceMs', color: C.cyan, label: 'inf', width: 1.75, fill: true }] } },
      { title: 'Track confidence', cols: ['confidence'], fmtV: (v) => fmt.n(v.confidence, 3), color: C.teal, chart: { range: [0, 1], decimals: 1, refs: [{ value: cfg.tracking.minConfidence, color: C.amber, label: 'min' }], series: [{ col: 'confidence', color: C.teal, label: 'conf', width: 1.75, fill: true }] } },
    ],
    optics: [
      { title: 'Ambient at counter (lx)', cols: ['lux'], fmtV: (v) => `${fmt.i(v.lux)} lx`, color: C.amber, chart: { range: 'auto', minSpan: 60, decimals: 0, series: [{ col: 'lux', color: C.amber, label: 'lx', width: 1.75, fill: true }] } },
      { title: 'Projection contrast', cols: ['contrast'], fmtV: (v) => `${fmt.n(v.contrast, 2)}:1`, color: C.cyan, chart: { range: 'auto', minSpan: 1, decimals: 1, refs: [{ value: 2, color: C.rose, label: 'legibility floor' }], series: [{ col: 'contrast', color: C.cyan, label: 'C', width: 1.75, fill: true }] } },
      { title: 'Surface distance', cols: ['activeDist'], fmtV: (v) => `${fmt.m(v.activeDist)} m`, color: C.cyan, strip: true, chart: { range: [0, cfg.selection.maxDistanceM], decimals: 1, series: [{ col: 'activeDist', color: C.cyan, label: 'd', width: 1.75, fill: true }] } },
    ],
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-col overflow-hidden border-t border-line bg-ink-900">
      <div className="flex h-9 shrink-0 items-center gap-3 border-b border-line px-4">
        <span className="inline-block h-[7px] w-[7px] rounded-full bg-teal" />
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-fg">Live telemetry</span>
        <div className="flex gap-0.5">
          {(['position', 'vision', 'optics'] as Tab[]).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`rounded-[2px] px-2 py-[2px] font-mono text-[11px] uppercase ${tab === t ? 'bg-cyan/15 text-cyan' : 'text-fg-mute hover:text-fg-dim'}`}>
              {t}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        {f && (
          <span className="tnum truncate font-mono text-[11px] text-fg-dim">
            frame #{f.seq} · {cfg.camera.id} {fmt.i(f.health.camera.fps)} fps · inf {fmt.n(f.health.camera.inferenceMs)} ms · track {f.track.id ? `#${f.track.id} ${f.track.status}` : '—'} · surface <span className="text-cyan">{f.selection.activeId ?? '∅'}</span>
          </span>
        )}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.25fr)] gap-2.5 p-2.5">
        {cards[tab].map((c) => (
          <ChartCard key={`${tab}-${c.title}`} {...c} />
        ))}
        <Card title="Event stream" aside={<Prov p="MEAS" />}>
          <EventLog dense />
        </Card>
      </div>
    </div>
  )
}

interface CardProps {
  title: string
  cols: HistoryColumn[]
  fmtV: (v: Record<string, number>) => string
  color: string
  strip?: boolean
  chart: Omit<TimeSeriesProps, 'title'>
}

function ChartCard({ title, cols, fmtV, color, strip, chart }: CardProps) {
  const v = useLatest(cols)
  return (
    <Card title={title} aside={<span className="tnum shrink-0 whitespace-nowrap font-mono text-[12px]" style={{ color }}>{fmtV(v)}</span>}>
      <TimeSeries {...chart} surfaceStrip={strip ? { colors: surfaceColor } : undefined} />
    </Card>
  )
}

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-col rounded-[3px] border border-line bg-ink-850">
      <div className="flex h-7 shrink-0 items-center gap-2 px-3">
        <span className="truncate font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-dim">{title}</span>
        <div className="flex-1" />
        {aside}
      </div>
      <div className="min-h-0 flex-1 pb-1">{children}</div>
    </div>
  )
}
