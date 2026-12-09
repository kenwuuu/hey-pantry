import type { ReactNode } from 'react'
import { PROVENANCE_INFO, type Provenance } from '../../contracts/provenance'
import { PROV_COLOR } from './theme'

export function Prov({ p }: { p: Provenance }) {
  return (
    <span
      title={`${PROVENANCE_INFO[p].label}: ${PROVENANCE_INFO[p].description}`}
      className="inline-flex h-[14px] shrink-0 items-center rounded-[2px] px-[4px] font-mono text-[9px] font-medium leading-none tracking-wider"
      style={{ color: PROV_COLOR[p], background: `${PROV_COLOR[p]}1c` }}
    >
      {p}
    </span>
  )
}

type Tone = 'ok' | 'warn' | 'bad' | 'accent' | 'dim'
const TONE: Record<Tone, string> = { ok: 'text-teal', warn: 'text-amber', bad: 'text-rose', accent: 'text-cyan', dim: 'text-fg-mute' }

/** Key/value telemetry line with provenance. */
export function Readout({ label, value, unit, p, tone, title }: { label: ReactNode; value: ReactNode; unit?: string; p?: Provenance; tone?: Tone; title?: string }) {
  return (
    <div className="flex items-baseline gap-2 py-[3px]" title={title}>
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-dim">{label}</span>
      <span className={`tnum font-mono text-[12.5px] ${tone ? TONE[tone] : 'text-fg'}`}>{value}</span>
      {unit !== undefined && <span className="w-8 font-mono text-[11px] text-fg-mute">{unit}</span>}
      {p && <Prov p={p} />}
    </div>
  )
}

export interface TileSpec {
  label: string
  value: ReactNode
  unit?: string
  p?: Provenance
  tone?: Tone
  title?: string
}

/** Two-column grid of big-number metric tiles. */
export function Tiles({ items, cols = 2 }: { items: TileSpec[]; cols?: 2 | 3 }) {
  return (
    <div className={`grid ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'} gap-px overflow-hidden rounded-[3px] border border-line bg-line`}>
      {items.map((t) => (
        <div key={t.label} className="min-w-0 bg-ink-850 px-3 py-2" title={t.title}>
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate font-mono text-[9.5px] uppercase tracking-[0.12em] text-fg-mute">{t.label}</span>
            {t.p && <Prov p={t.p} />}
          </div>
          <div className={`tnum mt-0.5 truncate font-mono text-[18px] leading-tight ${t.tone ? TONE[t.tone] : 'text-fg'}`}>
            {t.value}
            {t.unit && <span className="ml-1 text-[12px] text-fg-mute">{t.unit}</span>}
          </div>
        </div>
      ))}
    </div>
  )
}

export function Section({ title, aside, children, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`border-b border-line px-4 py-3.5 ${className}`}>
      <header className="mb-2.5 flex items-center gap-2">
        <h3 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.18em] text-fg-mute">{title}</h3>
        <div className="flex-1" />
        <div className="font-mono text-[10.5px] text-cyan">{aside}</div>
      </header>
      {children}
    </section>
  )
}

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
  size = 'sm',
}: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
  size?: 'sm' | 'xs'
}) {
  return (
    <div className="inline-flex flex-wrap gap-0.5 rounded-[3px] border border-line bg-ink-950/60 p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          aria-pressed={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`rounded-[2px] transition-colors ${size === 'xs' ? 'px-2 py-[3px] text-[11.5px]' : 'px-2.5 py-1 text-[12.5px]'} ${
            o.value === value ? 'bg-cyan font-medium text-ink-950' : 'text-fg-dim hover:bg-ink-700 hover:text-fg'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Btn({
  children,
  onClick,
  active,
  tone,
  title,
  disabled,
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  active?: boolean
  tone?: 'warn' | 'bad'
  title?: string
  disabled?: boolean
  className?: string
}) {
  const toneCls = active
    ? tone === 'bad'
      ? 'border-rose/70 bg-rose/12 text-rose'
      : tone === 'warn'
        ? 'border-amber/70 bg-amber/12 text-amber'
        : 'border-cyan/70 bg-cyan/15 text-cyan'
    : 'border-line-strong bg-ink-850 text-fg-dim hover:border-cyan/40 hover:text-fg'
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-[3px] border px-2.5 py-[5px] text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${toneCls} ${className}`}
    >
      {children}
    </button>
  )
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  format,
  p = 'CFG',
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  onChange: (v: number) => void
  format?: (v: number) => string
  p?: Provenance
}) {
  return (
    <label className="block py-1.5">
      <div className="flex items-baseline gap-2">
        <span className="flex-1 text-[12.5px] text-fg-dim">{label}</span>
        <span className="tnum font-mono text-[12.5px] text-fg">{format ? format(value) : value}</span>
        {unit && <span className="font-mono text-[11px] text-fg-mute">{unit}</span>}
        <Prov p={p} />
      </div>
      <input type="range" className="mt-1 w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

export function NumField({
  label,
  value,
  onChange,
  step = 0.01,
  unit = 'm',
  min,
  max,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  step?: number
  unit?: string
  min?: number
  max?: number
}) {
  return (
    <label className="flex items-center gap-1.5 font-mono text-[11.5px]">
      <span className="w-10 shrink-0 text-fg-mute">{label}</span>
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        value={Number.isFinite(value) ? +value.toFixed(4) : 0}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v)) onChange(v)
        }}
        className="tnum w-full min-w-0 rounded-[2px] border border-line-strong bg-ink-950 px-1.5 py-[3px] text-fg outline-none focus:border-cyan/70"
      />
      <span className="w-5 shrink-0 text-fg-mute">{unit}</span>
    </label>
  )
}

export function Dot({ state }: { state: 'online' | 'degraded' | 'offline' | 'idle' }) {
  const c = { online: 'bg-teal', degraded: 'bg-amber', offline: 'bg-rose', idle: 'bg-fg-mute' }[state]
  return <span className={`inline-block h-[7px] w-[7px] rounded-full ${c} ${state === 'online' ? '' : 'pulse'}`} />
}

/** Thin horizontal bar for a 0–1 quantity. */
export function Bar({ value, color = 'var(--color-cyan)', marker }: { value: number; color?: string; marker?: number }) {
  return (
    <div className="relative h-[4px] w-full rounded-full bg-ink-700">
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }} />
      {marker !== undefined && <div className="absolute -inset-y-[3px] w-[2px] bg-fg-dim" style={{ left: `${Math.max(0, Math.min(1, marker)) * 100}%` }} />}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-3 py-6 text-center text-[12px] text-fg-mute">{children}</div>
}
