import { useMemo, useState, type ReactNode } from 'react'
import type {
  ApplianceKind,
  ApplianceSpec,
  CabinetKind,
  CabinetSpec,
  CountertopSpec,
  DoorSpec,
  DoorStyle,
  HandleEdge,
  KitchenConfig,
  WallId,
  WallSurfaceSpec,
} from '../../contracts/kitchen'
import { WALL_SURFACE_ID } from '../../contracts/kitchen'
import { createDefaultKitchen, withCamera } from '../../config/defaultKitchen'
import { buildCameraModel } from '../../spatial/camera'
import { wallLength } from '../../spatial/layout'
import { aimImageCenter, fixedProjectorAim, isMotorizedProjector } from '../../spatial/projector'
import { fullWallBand, wallCentreRange, wallReach, wallWindowSize } from '../../spatial/wallSurface'
import { rasterMappingFor } from '../../spatial/rasterMapping'
import { cameraCoverage, checkSpec, surfaceOptics, type IssueArea, type SpecIssue } from '../../spatial/specCheck'
import { cabinetAngle, cabinetFrontWidth, canProject, canShowRecipe, cornerBoxDepth, cornerCabinet, doorOf, surfaceFace } from '../../spatial/surfaces'
import { deg } from '../../spatial/vec'
import { app, useApp } from '../../state/store'
import { Btn, Prov, Readout, Section, Seg, Tiles } from '../common/primitives'
import { useLen, type LenUnits } from '../common/units'

/**
 * 08 Kitchen: the measured spec of the real room, entered in real-world
 * terms. Every field feeds the simulation live; checks flag combinations
 * that will not work in the real kitchen.
 */

type Tab = 'checks' | 'room' | 'cabinets' | 'counters' | 'appliances' | 'wall' | 'camera' | 'projector' | 'people'

const TABS: { value: Tab; label: string }[] = [
  { value: 'checks', label: 'Checks' },
  { value: 'room', label: 'Room' },
  { value: 'cabinets', label: 'Cabinets' },
  { value: 'counters', label: 'Counters' },
  { value: 'appliances', label: 'Appliances' },
  { value: 'wall', label: 'Wall' },
  { value: 'camera', label: 'Camera' },
  { value: 'projector', label: 'Projector' },
  { value: 'people', label: 'Light, user' },
]

const AREA_TAB: Record<IssueArea, Tab> = {
  room: 'room',
  cabinets: 'cabinets',
  counters: 'counters',
  appliances: 'appliances',
  wall: 'wall',
  camera: 'camera',
  projector: 'projector',
  environment: 'people',
}

const WALLS = [
  { value: 'back' as WallId, label: 'Back' },
  { value: 'left' as WallId, label: 'Left' },
  { value: 'right' as WallId, label: 'Right' },
]

// ───────────────────────────────────────────── editing

/**
 * Field edits preview immediately (store + provider), then commit once typing
 * pauses: one persisted change, one event and one undo step per burst.
 */
let burst: { before: KitchenConfig; timer: number } | null = null

function useSpec() {
  const cfg = useApp((s) => s.config)
  const set = (next: KitchenConfig, commitImmediately = false) => {
    if (commitImmediately) {
      const before = burst?.before ?? app.get().config
      if (burst) window.clearTimeout(burst.timer)
      burst = null
      app.commitLayout(next, before)
      return
    }
    if (!burst) burst = { before: app.get().config, timer: 0 }
    window.clearTimeout(burst.timer)
    app.previewConfig(next)
    app.get().send({ type: 'config.update', config: next, preview: true })
    burst.timer = window.setTimeout(() => {
      const b = burst
      burst = null
      if (b) app.commitLayout(app.get().config, b.before)
    }, 450)
  }
  return [cfg, set] as const
}

const fmtNum = (v: number, digits: number) => (Number.isFinite(v) ? String(+v.toFixed(digits)) : '')

/** Number input that keeps what is typed until it is valid, then reports it. */
function NumInput({
  value,
  onChange,
  step = 1,
  min,
  max,
  digits = 2,
  wide = false,
}: {
  value: number
  onChange: (v: number) => void
  step?: number
  min?: number
  max?: number
  digits?: number
  wide?: boolean
}) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? fmtNum(value, digits)
  const n = Number(shown)
  const valid = shown !== '' && Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)
  return (
    <input
      type="number"
      step={step}
      value={shown}
      onFocus={(e) => {
        setText(fmtNum(value, digits))
        e.currentTarget.select()
      }}
      onChange={(e) => {
        setText(e.target.value)
        const v = Number(e.target.value)
        if (e.target.value !== '' && Number.isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max)) onChange(v)
      }}
      onBlur={() => setText(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      title={min !== undefined || max !== undefined ? `${min ?? '−∞'} to ${max ?? '∞'}` : undefined}
      className={`tnum ${wide ? 'w-[92px]' : 'w-[76px]'} min-w-0 rounded-[2px] border bg-ink-950 px-1.5 py-[3px] text-right font-mono text-[12px] text-fg outline-none ${valid ? 'border-line-strong focus:border-cyan/70' : 'border-rose/70'}`}
    />
  )
}

/** One labelled measurement per row: label (with how-to-measure hint), input, unit. */
function Row({ label, hint, unit, children }: { label: ReactNode; hint?: string; unit?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 py-[3px]">
      <span className="min-w-0 flex-1 text-[12.5px] leading-tight text-fg-dim" title={hint}>
        {label}
        {hint && <span className="ml-1 cursor-help text-[10.5px] text-fg-mute">ⓘ</span>}
      </span>
      {children}
      <span className="w-7 shrink-0 font-mono text-[11px] text-fg-mute">{unit ?? ''}</span>
    </div>
  )
}

function LenRow({
  label,
  hint,
  value,
  onChange,
  min = 0,
  max,
  L,
}: {
  label: ReactNode
  hint?: string
  value: number
  onChange: (m: number) => void
  min?: number
  max?: number
  L: LenUnits
}) {
  return (
    <Row label={label} hint={hint} unit={L.unit}>
      <NumInput
        value={L.toField(value)}
        step={L.step}
        digits={L.unit === 'in' ? 2 : 1}
        min={min === undefined ? undefined : L.toField(min)}
        max={max === undefined ? undefined : L.toField(max)}
        onChange={(v) => onChange(L.fromField(v))}
      />
    </Row>
  )
}

function SegRow<T extends string | number>({ label, hint, value, options, onChange }: { label: string; hint?: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex items-center gap-2 py-[3px]">
      <span className="min-w-0 flex-1 text-[12.5px] text-fg-dim" title={hint}>
        {label}
        {hint && <span className="ml-1 cursor-help text-[10.5px] text-fg-mute">ⓘ</span>}
      </span>
      <Seg size="xs" value={value} options={options} onChange={onChange} />
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <div className="mt-1.5 text-[11.5px] leading-snug text-fg-mute">{children}</div>
}

function Sub({ children }: { children: ReactNode }) {
  return <div className="mb-0.5 mt-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-fg-mute first:mt-0">{children}</div>
}

const nextId = (prefix: string, taken: string[]) => {
  let n = taken.length + 1
  while (taken.includes(`${prefix}${n}`)) n++
  return `${prefix}${n}`
}

// ───────────────────────────────────────────── panel

export function KitchenPanel() {
  const [tab, setTab] = useState<Tab>('checks')
  const units = useApp((s) => s.units)
  const cfg = useApp((s) => s.config)
  const L = useLen()
  const issues = useMemo(() => checkSpec(cfg, L.fmt), [cfg, L.fmt])
  const undo = useApp((s) => s.layoutUndo.length)
  const bad = issues.filter((i) => i.level === 'bad').length
  const warn = issues.length - bad
  const count = (t: Tab) => issues.filter((i) => AREA_TAB[i.area] === t).length

  return (
    <div>
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <Seg size="xs" value={units} onChange={(u) => app.setUnits(u)} options={[{ value: 'metric', label: 'cm' }, { value: 'imperial', label: 'in' }]} />
        <div className="flex-1" />
        <Btn disabled={!undo} onClick={() => app.undoLayout()} title="Undo the last change (fields or drags)">
          Undo{undo ? ` ${undo}` : ''}
        </Btn>
        <LayoutButton />
      </div>
      <div className="grid grid-cols-4 gap-1 border-b border-line px-3 py-2">
        {TABS.map((t) => {
          const n = t.value === 'checks' ? issues.length : count(t.value)
          const tone = t.value === 'checks' ? (bad ? 'rose' : warn ? 'amber' : '') : issues.some((i) => AREA_TAB[i.area] === t.value && i.level === 'bad') ? 'rose' : n ? 'amber' : ''
          return (
            <button
              key={t.value}
              onClick={() => setTab(t.value)}
              className={`relative truncate rounded-[3px] border px-1 py-[5px] text-[11.5px] ${tab === t.value ? 'border-cyan/60 bg-cyan/12 text-cyan' : 'border-line text-fg-dim hover:border-line-strong hover:text-fg'}`}
            >
              {t.label}
              {n > 0 && <span className={`ml-1 font-mono text-[10px] ${tone === 'rose' ? 'text-rose' : 'text-amber'}`}>{n}</span>}
            </button>
          )
        })}
      </div>
      {tab === 'checks' && <ChecksTab issues={issues} onJump={(i) => jump(i, setTab)} />}
      {tab === 'room' && <RoomTab />}
      {tab === 'cabinets' && <CabinetsTab />}
      {tab === 'counters' && <CountersTab />}
      {tab === 'appliances' && <AppliancesTab />}
      {tab === 'wall' && <WallTab />}
      {tab === 'camera' && <CameraTab />}
      {tab === 'projector' && <ProjectorTab />}
      {tab === 'people' && <PeopleTab />}
    </div>
  )
}

function jump(i: SpecIssue, setTab: (t: Tab) => void) {
  setTab(AREA_TAB[i.area])
  if (i.target && i.area === 'cabinets') app.set({ focusCabinetId: i.target })
  if (i.target && app.get().config.cabinets.some((c) => c.id === i.target) && i.area === 'projector') app.set({ focusCabinetId: i.target })
}

function LayoutButton() {
  const on = useApp((s) => s.layoutEdit)
  return (
    <Btn active={on} tone={on ? 'warn' : undefined} onClick={() => app.setLayoutEdit(!on)} title="Drag cabinets, the camera and the projector in the 3D view">
      {on ? 'Done dragging' : 'Drag in 3D'}
    </Btn>
  )
}

// ───────────────────────────────────────────── checks

function ChecksTab({ issues, onJump }: { issues: SpecIssue[]; onJump: (i: SpecIssue) => void }) {
  const cfg = useApp((s) => s.config)
  const L = useLen()
  const cov = useMemo(() => cameraCoverage(cfg), [cfg])
  const optics = useMemo(() => surfaceOptics(cfg), [cfg])
  const bad = issues.filter((i) => i.level === 'bad')
  const warn = issues.filter((i) => i.level === 'warn')
  return (
    <>
      <Section title="Spec check" aside={<Prov p="DER" />}>
        <Tiles
          cols={3}
          items={[
            { label: 'errors', value: bad.length, tone: bad.length ? 'bad' : 'ok' },
            { label: 'warnings', value: warn.length, tone: warn.length ? 'warn' : 'ok' },
            { label: 'surfaces', value: `${optics.filter((o) => o.fits && o.coverage === 'reachable').length}/${optics.length}`, title: 'Projectable doors the projector can fully cover' },
          ]}
        />
        <div className="mt-2">
          <Readout label="room" value={`${L.fmt(cfg.room.width)} × ${L.fmt(cfg.room.depth)} × ${L.fmt(cfg.room.height)}`} />
          <Readout label="person fully in camera view" value={`${Math.round(cov.full * 100)}%`} unit="floor" tone={cov.full < 0.75 ? 'warn' : 'ok'} p="DER" />
        </div>
        {issues.length === 0 ? (
          <div className="mt-2 rounded-[3px] border border-teal/30 bg-teal/8 px-3 py-2 text-[12.5px] text-teal">Everything measured fits together.</div>
        ) : (
          <div className="mt-2 space-y-1">
            {[...bad, ...warn].map((i, k) => (
              <button
                key={k}
                onClick={() => onJump(i)}
                className={`flex w-full items-start gap-2 rounded-[3px] border px-2.5 py-1.5 text-left text-[12px] leading-snug hover:bg-ink-800 ${i.level === 'bad' ? 'border-rose/35 text-rose' : 'border-amber/30 text-amber'}`}
              >
                <span className="mt-[1px] shrink-0 font-mono text-[10px] uppercase tracking-wider opacity-80">{i.area === 'environment' ? 'env' : i.area}</span>
                <span className="text-fg">{i.message}</span>
              </button>
            ))}
          </div>
        )}
      </Section>
      <Section title="What to measure">
        <ol className="list-decimal space-y-1 pl-4 text-[12px] leading-snug text-fg-dim">
          <li>Room: wall-to-wall width (along the cabinet wall), depth and ceiling height.</li>
          <li>Each cabinet: which wall, distance from the back-left corner to its left side, width, depth, bottom height and height. Door count, style, handle position and finish.</li>
          <li>Counters and appliances the same way; they block walking and the camera.</li>
          <li>Camera: position and height of the lens, and the floor point at the centre of its image. Lens field of view from the spec sheet.</li>
          <li>Projector: lens position and height, throw ratio (zoom setting), lens shift and brightness from the spec sheet.</li>
          <li>Light at the counter with a lux meter (phone apps are close enough), lights off and on.</li>
        </ol>
        <Note>Corner (0, 0) is where the back wall meets the left wall, on the floor. Along the back wall is +x, into the room is +y.</Note>
      </Section>
    </>
  )
}

// ───────────────────────────────────────────── room

function RoomTab() {
  const [cfg, set] = useSpec()
  const L = useLen()
  const room = (p: Partial<KitchenConfig['room']>) => set({ ...cfg, room: { ...cfg.room, ...p } })
  return (
    <Section title="Room" aside={<Prov p="CFG" />}>
      <LenRow L={L} label="Width (along back wall)" hint="Wall to wall along the back wall, at counter height." value={cfg.room.width} min={1.5} max={15} onChange={(v) => room({ width: v })} />
      <LenRow L={L} label="Depth (back wall to opposite)" hint="From the back wall to the far side of the room or the edge of the area the camera should cover." value={cfg.room.depth} min={1.5} max={15} onChange={(v) => room({ depth: v })} />
      <LenRow L={L} label="Ceiling height" hint="Floor to ceiling where the projector is mounted." value={cfg.room.height} min={2} max={5} onChange={(v) => room({ height: v })} />
      <Sub>name</Sub>
      <input
        value={cfg.name}
        onChange={(e) => set({ ...cfg, name: e.target.value.slice(0, 60) })}
        className="w-full rounded-[2px] border border-line-strong bg-ink-950 px-2 py-[4px] text-[12.5px] text-fg outline-none focus:border-cyan/70"
      />
      <Note>Floor area {(cfg.room.width * cfg.room.depth).toFixed(1)} m². Shrinking the room does not move what is in it; Checks lists anything left outside.</Note>
    </Section>
  )
}

// ───────────────────────────────────────────── cabinets

const KIND_PRESET: Record<CabinetKind, Pick<CabinetSpec, 'depth' | 'elevation' | 'height' | 'projectable'>> = {
  upper: { depth: 0.34, elevation: 1.42, height: 0.72, projectable: true },
  base: { depth: 0.58, elevation: 0.1, height: 0.78, projectable: false },
  tall: { depth: 0.6, elevation: 0.1, height: 2.1, projectable: true },
}

const FINISHES: { label: string; color: string; reflectance: number }[] = [
  { label: 'White', color: '#ece8e1', reflectance: 0.8 },
  { label: 'Cream', color: '#e3d6bd', reflectance: 0.65 },
  { label: 'Light wood', color: '#c9a77c', reflectance: 0.45 },
  { label: 'Grey', color: '#8b9096', reflectance: 0.3 },
  { label: 'Navy', color: '#2b3d57', reflectance: 0.12 },
  { label: 'Dark wood', color: '#5a3d28', reflectance: 0.12 },
]

function CabinetsTab() {
  const [cfg, set] = useSpec()
  const L = useLen()
  const [selLocal, setSel] = useState(cfg.cabinets[0]?.id ?? '')
  const focus = useApp((s) => s.focusCabinetId)
  const sel = focus && cfg.cabinets.some((x) => x.id === focus) ? focus : selLocal
  const choose = (id: string) => {
    setSel(id)
    app.set({ focusCabinetId: id || null })
  }
  const c = cfg.cabinets.find((x) => x.id === sel)
  const cornerDepth = c && cornerBoxDepth(c, cfg.room.width)
  const patch = (p: Partial<CabinetSpec>) => {
    if (!c) return
    const next = { ...c, ...p }
    if (next.angledFront) next.angledFront = cabinetAngle(next)
    set({ ...cfg, cabinets: cfg.cabinets.map((x) => x.id === sel ? next : x) })
  }
  const add = (kind: CabinetKind) => {
    const prefix = kind === 'upper' ? 'U' : kind === 'base' ? 'B' : 'T'
    const id = nextId(prefix, cfg.cabinets.map((x) => x.id))
    const wall = c?.wall ?? 'back'
    const width = 0.6
    // first gap on the wall at this height that fits, else the wall start
    const same = cfg.cabinets.filter((x) => x.wall === wall && x.kind === kind).sort((a, b) => a.offset - b.offset)
    let offset = 0
    for (const o of same) if (o.offset < offset + width - 0.005) offset = Math.max(offset, o.offset + o.width)
    offset = Math.min(offset, Math.max(0, wallLength(cfg, wall) - width))
    set({ ...cfg, cabinets: [...cfg.cabinets, { id, label: id, kind, wall, offset, width, ...KIND_PRESET[kind] }] })
    choose(id)
  }
  const duplicate = () => {
    if (!c) return
    const id = nextId(c.id.replace(/\d+$/, '') || 'C', cfg.cabinets.map((x) => x.id))
    set({ ...cfg, cabinets: [...cfg.cabinets, { ...structuredClone(c), id, label: id, offset: c.offset + c.width }] })
    choose(id)
  }
  const del = () => {
    if (!c) return
    set({
      ...cfg,
      cabinets: cfg.cabinets.filter((x) => x.id !== sel),
      surfaceWarps: cfg.surfaceWarps.filter((w) => w.surfaceId !== sel),
      rasterMappings: cfg.rasterMappings?.filter((mapping) => mapping.surfaceId !== sel),
    })
    choose(cfg.cabinets.find((x) => x.id !== sel)?.id ?? '')
  }
  const byWall = (w: WallId) => cfg.cabinets.filter((x) => x.wall === w).sort((a, b) => a.offset - b.offset || b.elevation - a.elevation)

  return (
    <>
      <Section title="Cabinets" aside={<div className="flex gap-1"><Btn onClick={() => add('upper')}>+ Upper</Btn><Btn onClick={() => add('base')}>+ Base</Btn><Btn onClick={() => add('tall')}>+ Tall</Btn></div>}>
        {WALLS.map((w) => (
          <div key={w.value} className="flex items-center gap-2 py-[3px]">
            <span className="w-10 shrink-0 font-mono text-[10.5px] uppercase text-fg-mute">{w.label}</span>
            <div className="flex flex-wrap gap-1">
              {byWall(w.value).map((x) => (
                <button
                  key={x.id}
                  onClick={() => choose(x.id)}
                  title={`${x.kind}${canShowRecipe(x) ? ' · projectable' : canProject(x) ? ' · animations only' : ''}`}
                  className={`rounded-[2px] border px-1.5 py-[2px] font-mono text-[11px] ${sel === x.id ? 'border-cyan/60 bg-cyan/12 text-cyan' : 'border-line text-fg-dim hover:text-fg'} ${canProject(x) ? '' : 'opacity-70'}`}
                >
                  {x.label}
                </button>
              ))}
              {byWall(w.value).length === 0 && <span className="text-[11.5px] text-fg-mute">none</span>}
            </div>
          </div>
        ))}
        <Note>Click a cabinet here or in the 3D view. Dimmed ones take no projection.</Note>
      </Section>
      {c && (
        <>
          <Section title={`${c.label} · placement`} aside={<div className="flex gap-1"><Btn onClick={duplicate}>Duplicate</Btn><Btn tone="bad" onClick={del}>Delete</Btn></div>}>
            <div className="flex items-center gap-2 py-[3px]">
              <span className="flex-1 text-[12.5px] text-fg-dim">Label</span>
              <input
                value={c.label}
                onChange={(e) => patch({ label: e.target.value.slice(0, 8) })}
                className="w-[76px] rounded-[2px] border border-line-strong bg-ink-950 px-1.5 py-[3px] text-right font-mono text-[12px] text-fg outline-none focus:border-cyan/70"
              />
              <span className="w-7" />
            </div>
            <SegRow label="Type" value={c.kind} onChange={(v: CabinetKind) => patch({ kind: v })} options={[{ value: 'upper', label: 'Upper' }, { value: 'base', label: 'Base' }, { value: 'tall', label: 'Tall' }]} />
            <SegRow label="Wall" value={c.wall} options={WALLS} onChange={(v: WallId) => {
              const moved = { ...c, wall: v, offset: Math.min(c.offset, Math.max(0, wallLength(cfg, v) - c.width)) }
              patch(cornerDepth === undefined ? moved : cornerCabinet(moved, cfg.room.width, c.width, cornerDepth))
            }} />
            {cornerDepth === undefined && <><LenRow
              L={L}
              label={c.wall === 'back' ? 'From left corner' : 'From back corner'}
              hint={c.wall === 'back' ? 'Along the back wall, from the left wall to the cabinet’s left side.' : 'Along this wall, from the back wall to the cabinet’s nearer side.'}
              value={c.offset}
              max={wallLength(cfg, c.wall)}
              onChange={(v) => patch({ offset: v })}
            />
            <LenRow L={L} label="Width" hint="Outside width of the box, side panel to side panel." value={c.width} min={0.1} max={3} onChange={(v) => patch({ width: v })} />
            <LenRow L={L} label="Depth (incl. doors)" hint="From the mounting wall to the cabinet’s furthest front edge." value={c.depth} min={0.05} max={1.2} onChange={(v) => patch({ depth: v })} /></>}
            <CabinetFrontFields c={c} roomWidth={cfg.room.width} patch={patch} />
            <LenRow L={L} label="Bottom height" hint="Floor to the underside of the cabinet (for base cabinets: the toe-kick height)." value={c.elevation} max={cfg.room.height} onChange={(v) => patch({ elevation: v })} />
            <LenRow L={L} label="Height" hint="Bottom of the box to the top, excluding crown moulding." value={c.height} min={0.1} max={cfg.room.height} onChange={(v) => patch({ height: v })} />
            <Readout label="top at" value={L.fmt(c.elevation + c.height)} p="DER" />
          </Section>
          <DoorSection c={c} patch={patch} />
          <ProjectionSection c={c} patch={patch} />
        </>
      )}
    </>
  )
}

const ASPECTS = [{ value: 4 / 3, label: '4:3' }, { value: 1.6, label: '16:10' }, { value: 16 / 9, label: '16:9' }, { value: 2, label: '2:1' }]

function WallTab() {
  const [cfg, set] = useSpec()
  const L = useLen()
  const w = cfg.wallSurface
  if (!w) {
    return (
      <Section title="Wall band">
        <Note>No wall band. Add one to try the recipe in a window that glides along the wall in front of you.</Note>
        <div className="mt-2"><Btn onClick={() => set({ ...cfg, wallSurface: createDefaultKitchen().wallSurface })}>Add wall band</Btn></div>
      </Section>
    )
  }
  const patch = (p: Partial<WallSurfaceSpec>) => set({ ...cfg, wallSurface: { ...w, ...p } })
  const win = wallWindowSize(w)
  const [lo, hi] = wallCentreRange(w)
  const reach = wallReach(cfg)
  const fullReach = wallReach(cfg, fullWallBand(cfg, w))
  const motorized = isMotorizedProjector(cfg.projector)
  const mapped = !!rasterMappingFor(cfg, WALL_SURFACE_ID)
  const covered = !!reach && reach[0] <= w.offset + 0.01 && reach[1] >= w.offset + w.width - 0.01
  const aimAtBand = () => {
    const along = w.offset + w.width / 2
    const z = (w.bottom + w.top) / 2
    const target = w.wall === 'back' ? { x: along, y: 0, z } : w.wall === 'left' ? { x: 0, y: along, z } : { x: cfg.room.width, y: along, z }
    const a = aimImageCenter(cfg.projector, target)
    set({ ...cfg, projector: { ...cfg.projector, fixedAim: { panDeg: Math.round(a.panDeg), tiltDeg: Math.round(a.tiltDeg) } } })
  }

  return (
    <>
      <Section title="Wall band" aside={<Btn tone="bad" onClick={() => set({ ...cfg, wallSurface: undefined, projectionTarget: 'doors' })}>Remove</Btn>}>
        <Note>The strip of wall the recipe window glides along, usually the backsplash between the counter and the upper cabinets. Map its four corners once in Projection; the window follows you inside it.</Note>
        <SegRow label="Show recipe on" value={cfg.projectionTarget === 'wall' ? 'wall' : 'doors'} onChange={(v) => set({ ...cfg, projectionTarget: v as 'doors' | 'wall' })}
          options={[{ value: 'doors', label: 'Doors' }, { value: 'wall', label: 'Wall' }]} />
        <SegRow label="Wall" value={w.wall} options={WALLS} onChange={(v: WallId) => patch({ wall: v, offset: Math.min(w.offset, Math.max(0, wallLength(cfg, v) - w.width)) })} />
        <LenRow L={L} label={w.wall === 'back' ? 'From left corner' : 'From back corner'} hint="Where the mapped band starts along the wall." value={w.offset} max={wallLength(cfg, w.wall)} onChange={(v) => patch({ offset: v })} />
        <LenRow L={L} label="Band length" hint="Along the wall. The window travels inside this length." value={w.width} min={0.2} max={wallLength(cfg, w.wall)} onChange={(v) => patch({ width: v })} />
        <LenRow L={L} label="Bottom height" hint="Usually the countertop surface." value={w.bottom} max={cfg.room.height} onChange={(v) => patch({ bottom: v })} />
        <LenRow L={L} label="Top height" hint="Usually the underside of the upper cabinets (or the hood behind the range)." value={w.top} min={w.bottom + 0.1} max={cfg.room.height} onChange={(v) => patch({ top: v })} />
        <SegRow label="Window shape" value={ASPECTS.find((a) => Math.abs(a.value - w.aspect) < 1e-3)?.value ?? w.aspect} options={ASPECTS} onChange={(v: number) => patch({ aspect: v })} />
        <Readout label="window" value={`${L.fmt(win.widthM)} × ${L.fmt(win.heightM)}`} p="DER" />
        <Readout label="window centre travels" value={`${L.fmt(lo)} – ${L.fmt(hi)}`} p="DER" />
        {mapped && <Note>Re-map the band in Projection after changing its size or position: the saved corners belong to the old band.</Note>}
      </Section>
      <Section title="Projector reach" aside={motorized ? 'motorized' : 'fixed mount'}>
        <Readout label="covers this band" value={!reach ? 'none of it' : covered ? 'all of it' : `${L.fmt(reach[0])} – ${L.fmt(reach[1])}`} tone={covered ? undefined : 'warn'} p="DER" />
        <Readout label="covers this wall, band height" value={fullReach ? `${L.fmt(fullReach[0])} – ${L.fmt(fullReach[1])}` : 'none of it'} p="DER" />
        <div className="mt-2 flex flex-wrap gap-1">
          <Btn disabled={!fullReach} onClick={() => fullReach && patch({ offset: fullReach[0], width: Math.max(0.2, fullReach[1] - fullReach[0]) })}
            title="Set the band to the part of this wall the projector covers from bottom to top">Fit band to reach</Btn>
          {!motorized && <Btn onClick={aimAtBand} title="Point the fixed projector at the middle of the band (changes the aim in Projector)">Aim projector at band</Btn>}
        </div>
        <Note>A fixed projector covers about {fullReach ? L.fmt(fullReach[1] - fullReach[0]) : '0'} of this wall at the band's height. The window waits at the band's ends when you walk past them. Aiming at the band can move door coverage.</Note>
      </Section>
    </>
  )
}

function CabinetFrontFields({ c, roomWidth, patch }: { c: CabinetSpec; roomWidth: number; patch: (p: Partial<CabinetSpec>) => void }) {
  const L = useLen()
  const angle = cabinetAngle(c)
  const cornerDepth = cornerBoxDepth(c, roomWidth)
  const shape = cornerDepth !== undefined ? 'corner' : angle ? 'angled' : 'straight'
  // Side labels are read while looking at the cabinet from the room.
  const left = c.wall === 'left' ? 'end' : 'start'
  const right = c.wall === 'left' ? 'start' : 'end'
  const setShape = (next: string) => {
    if (next === 'straight') patch({ angledFront: undefined, depth: cornerDepth ?? c.depth })
    else if (next === 'angled') patch({ angledFront: { side: left, runM: c.width / 2, riseM: c.depth / 2 } })
    else patch(cornerCabinet(c, roomWidth, Math.max(c.width, c.depth + 0.25), c.depth))
  }
  return (
    <>
      <SegRow label="Front shape" value={shape} onChange={setShape}
        hint="Corner 45°: the cabinet sits in the room corner with a diagonal door joining the runs on both walls."
        options={[{ value: 'straight', label: 'Straight' }, { value: 'angled', label: 'Angled' }, { value: 'corner', label: 'Corner 45°' }]} />
      {cornerDepth !== undefined && (
        <>
          <LenRow L={L} label="Leg along each wall" hint="From the room corner to where the next cabinet starts, measured along either wall. Both legs are equal so the door sits at 45°."
            value={c.width} min={cornerDepth + 0.05} max={1.5} onChange={(leg) => patch(cornerCabinet(c, roomWidth, leg, cornerDepth))} />
          <LenRow L={L} label="Depth (incl. doors)" hint="Depth of the neighbouring cabinets on both walls: where the diagonal door meets their fronts."
            value={cornerDepth} min={0.05} max={c.width - 0.05} onChange={(d) => patch(cornerCabinet(c, roomWidth, c.width, d))} />
          <Readout label="diagonal door width" value={L.fmt(cabinetFrontWidth(c))} p="DER" />
        </>
      )}
      {shape === 'angled' && angle && (
        <>
          <SegRow label="Angled side" value={angle.side} options={[{ value: left, label: 'Left' }, { value: right, label: 'Right' }]}
            hint="Choose the side cut back when you face the cabinet from the room."
            onChange={(side) => patch({ angledFront: { ...angle, side } })} />
          <LenRow L={L} label="Cut along front" hint="Measure from the original square corner along the front edge to the first edge of the diagonal door. Use the full width if the door spans the entire front."
            value={angle.runM} min={0.01} max={c.width} onChange={(runM) => patch({ angledFront: { ...angle, runM } })} />
          <LenRow L={L} label="Cut along side" hint="Measure from the original square corner along the side panel toward the wall to the other edge of the diagonal door."
            value={angle.riseM} min={0.01} max={c.depth} onChange={(riseM) => patch({ angledFront: { ...angle, riseM } })} />
          <Readout label="diagonal door width" value={L.fmt(cabinetFrontWidth(c))} p="DER" />
        </>
      )}
    </>
  )
}

function DoorSection({ c, patch }: { c: CabinetSpec; patch: (p: Partial<CabinetSpec>) => void }) {
  const L = useLen()
  const d = doorOf(c)
  const setDoor = (p: Partial<DoorSpec>) => {
    const door = { ...d, ...p }
    // glass and open fronts cannot take an image
    const projectable = p.style === 'glass' || p.style === 'open' ? false : c.projectable
    patch({ door, projectable })
  }
  const doorW = cabinetFrontWidth(c) / d.count - d.gapM * (d.count === 2 ? 1.5 : 1)
  return (
    <Section title={`${c.label} · doors`} aside={<Prov p="CFG" />}>
      <SegRow label="Doors across" value={d.count} onChange={(v: 1 | 2) => setDoor({ count: v })} options={[{ value: 1, label: '1' }, { value: 2, label: '2' }]} />
      <SegRow
        label="Front"
        hint="Shaker doors have a raised frame; content stays on the flat centre panel. Glass and open shelves cannot take projection."
        value={d.style}
        onChange={(v: DoorStyle) => setDoor({ style: v })}
        options={[{ value: 'slab', label: 'Slab' }, { value: 'shaker', label: 'Shaker' }, { value: 'glass', label: 'Glass' }, { value: 'open', label: 'Open' }]}
      />
      {d.style === 'shaker' && <LenRow L={L} label="Frame width" hint="Width of the stiles and rails around the centre panel." value={d.railM} max={0.2} onChange={(v) => setDoor({ railM: v })} />}
      <LenRow L={L} label="Gap between doors" hint="Reveal between neighbouring doors." value={d.gapM} max={0.02} onChange={(v) => setDoor({ gapM: v })} />
      <SegRow
        label="Handles on"
        hint="Edge of the door the pulls are on; content keeps clear of it."
        value={d.handle}
        onChange={(v: HandleEdge) => setDoor({ handle: v })}
        options={[{ value: 'none', label: 'None' }, { value: 'bottom', label: 'Bot' }, { value: 'top', label: 'Top' }, { value: 'left', label: 'L' }, { value: 'right', label: 'R' }]}
      />
      {d.handle !== 'none' && <LenRow L={L} label="Keep clear of handle" hint="From the handle edge to where content may start: the pull length or offset, plus a little." value={d.handleClearM} max={0.3} onChange={(v) => setDoor({ handleClearM: v })} />}
      <Sub>finish</Sub>
      <div className="grid grid-cols-3 gap-1">
        {FINISHES.map((f) => (
          <button
            key={f.label}
            onClick={() => setDoor({ color: f.color, reflectance: f.reflectance })}
            className={`flex items-center gap-1.5 rounded-[2px] border px-1.5 py-[3px] text-[11px] ${d.color === f.color ? 'border-cyan/60 text-cyan' : 'border-line text-fg-dim hover:text-fg'}`}
          >
            <span className="h-3 w-3 shrink-0 rounded-[2px] border border-white/20" style={{ background: f.color }} />
            <span className="truncate">{f.label}</span>
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex items-center gap-2 py-[3px]">
        <span className="flex-1 text-[12.5px] text-fg-dim">Custom colour</span>
        <input type="color" value={d.color} onChange={(e) => setDoor({ color: e.target.value })} className="h-6 w-9 cursor-pointer border border-line-strong bg-transparent" />
        <span className="w-7" />
      </div>
      <Row label="Reflectance" hint="Share of light the finish reflects. Matte white ≈ 80%, light wood ≈ 45%, dark ≈ 10%. Darker doors make projected content dimmer." unit="%">
        <NumInput value={d.reflectance * 100} min={2} max={95} step={1} digits={0} onChange={(v) => setDoor({ reflectance: v / 100 })} />
      </Row>
      <label className="flex items-center gap-2 py-[3px] text-[12.5px] text-fg-dim">
        <input type="checkbox" checked={d.gloss} onChange={(e) => setDoor({ gloss: e.target.checked })} className="accent-cyan" />
        Glossy finish (shows a hotspot when hit head-on)
      </label>
      <Readout label="each door" value={`${L.fmt(Math.max(0, doorW))} × ${L.fmt(c.height)}`} p="DER" />
    </Section>
  )
}

function ProjectionSection({ c, patch }: { c: CabinetSpec; patch: (p: Partial<CabinetSpec>) => void }) {
  const cfg = useApp((s) => s.config)
  const L = useLen()
  const d = doorOf(c)
  const solid = d.style !== 'glass' && d.style !== 'open'
  const face = canProject(c) ? surfaceFace(c, cfg) : null
  const band = c.projectionBand
  return (
    <Section title={`${c.label} · projection`} aside={<Prov p="CFG" />}>
      <label className={`flex items-center gap-2 py-[3px] text-[12.5px] ${solid ? 'text-fg-dim' : 'text-fg-mute'}`}>
        <input type="checkbox" disabled={!solid} checked={c.projectable && solid} onChange={(e) => patch({ projectable: e.target.checked })} className="accent-cyan" />
        Show content on this door
      </label>
      <label className={`flex items-center gap-2 py-[3px] pl-5 text-[12.5px] ${face ? 'text-fg-dim' : 'text-fg-mute'}`}
        title="Off: the door is still mapped and gets animations and voice feedback, but the recipe never goes here.">
        <input type="checkbox" disabled={!face} checked={!!face && c.recipeContent !== false}
          onChange={(e) => patch({ recipeContent: e.target.checked ? undefined : false })} className="accent-cyan" />
        Recipe can show here
        {face && c.recipeContent === false && <span className="font-mono text-[10.5px] text-amber">animations only</span>}
      </label>
      {face && (
        <>
          <label className="flex items-center gap-2 py-[3px] text-[12.5px] text-fg-dim">
            <input
              type="checkbox"
              checked={!!band}
              onChange={(e) => patch({ projectionBand: e.target.checked ? { bottom: Math.max(c.elevation, 1.15), top: Math.min(c.elevation + c.height, 1.85) } : undefined })}
              className="accent-cyan"
            />
            Only part of the door (tall doors: keep content at eye level)
          </label>
          {band && (
            <>
              <LenRow L={L} label="Lowest content at" value={band.bottom} min={c.elevation} max={band.top} onChange={(v) => patch({ projectionBand: { ...band, bottom: v } })} />
              <LenRow L={L} label="Highest content at" value={band.top} min={band.bottom} max={c.elevation + c.height} onChange={(v) => patch({ projectionBand: { ...band, top: v } })} />
            </>
          )}
          <Readout label="content area" value={`${L.fmt(face.contentWidth)} × ${L.fmt(face.contentHeight)}`} p="DER" />
          <Note>After the {Math.round(cfg.surfaceMargin * 100)}% margin{d.style === 'shaker' ? ', the shaker frame' : ''}{d.handle !== 'none' ? ' and the handle keep-out' : ''}. See it in 04 Projection → door view.</Note>
        </>
      )}
    </Section>
  )
}

// ───────────────────────────────────────────── counters & appliances

function ListPicker<T extends { id: string }>({ items, sel, onSel, name }: { items: T[]; sel: string; onSel: (id: string) => void; name: (x: T) => string }) {
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((x) => (
        <button
          key={x.id}
          onClick={() => onSel(x.id)}
          className={`rounded-[2px] border px-1.5 py-[2px] font-mono text-[11px] ${sel === x.id ? 'border-cyan/60 bg-cyan/12 text-cyan' : 'border-line text-fg-dim hover:text-fg'}`}
        >
          {name(x)}
        </button>
      ))}
      {items.length === 0 && <span className="text-[12px] text-fg-mute">none yet</span>}
    </div>
  )
}

function CountersTab() {
  const [cfg, set] = useSpec()
  const L = useLen()
  const [sel, setSel] = useState(cfg.countertops[0]?.id ?? '')
  const ct = cfg.countertops.find((x) => x.id === sel)
  const patch = (p: Partial<CountertopSpec>) => set({ ...cfg, countertops: cfg.countertops.map((x) => (x.id === sel ? { ...x, ...p } : x)) })
  const add = () => {
    const id = nextId('CT', cfg.countertops.map((x) => x.id))
    set({ ...cfg, countertops: [...cfg.countertops, { id, wall: ct?.wall ?? 'back', offset: 0, width: 1.2, depth: 0.62, height: 0.91, thickness: 0.03 }] })
    setSel(id)
  }
  const del = () => {
    set({ ...cfg, countertops: cfg.countertops.filter((x) => x.id !== sel) })
    setSel(cfg.countertops.find((x) => x.id !== sel)?.id ?? '')
  }
  return (
    <>
      <Section title="Countertops" aside={<Btn onClick={add}>+ Add</Btn>}>
        <ListPicker items={cfg.countertops} sel={sel} onSel={setSel} name={(x) => x.id} />
        <Note>Counters stand on the floor: they block walking and where the operator can stand. Each straight run is one countertop.</Note>
      </Section>
      {ct && (
        <Section title={ct.id} aside={<Btn tone="bad" onClick={del}>Delete</Btn>}>
          <SegRow label="Wall" value={ct.wall} onChange={(v: WallId) => patch({ wall: v })} options={WALLS} />
          <LenRow L={L} label={ct.wall === 'back' ? 'From left corner' : 'From back corner'} value={ct.offset} max={wallLength(cfg, ct.wall)} onChange={(v) => patch({ offset: v })} />
          <LenRow L={L} label="Length" value={ct.width} min={0.1} max={wallLength(cfg, ct.wall)} onChange={(v) => patch({ width: v })} />
          <LenRow L={L} label="Depth (incl. overhang)" hint="From the wall to the front edge of the top." value={ct.depth} min={0.1} max={1.5} onChange={(v) => patch({ depth: v })} />
          <LenRow L={L} label="Top surface height" hint="Floor to the work surface. Standard is 36 in / 91 cm." value={ct.height} min={0.5} max={1.3} onChange={(v) => patch({ height: v })} />
          <LenRow L={L} label="Thickness" value={ct.thickness} min={0.005} max={0.15} onChange={(v) => patch({ thickness: v })} />
        </Section>
      )}
    </>
  )
}

const APPLIANCE_PRESET: Record<ApplianceKind, Omit<ApplianceSpec, 'id' | 'label' | 'kind' | 'wall' | 'offset'>> = {
  range: { width: 0.76, depth: 0.65, elevation: 0, height: 0.92 },
  sink: { width: 0.76, depth: 0.5, elevation: 0.72, height: 0.2 },
  fridge: { width: 0.9, depth: 0.75, elevation: 0, height: 1.78 },
  hood: { width: 0.76, depth: 0.5, elevation: 1.55, height: 0.35 },
  dishwasher: { width: 0.6, depth: 0.6, elevation: 0, height: 0.87 },
}

function AppliancesTab() {
  const [cfg, set] = useSpec()
  const L = useLen()
  const [sel, setSel] = useState(cfg.appliances[0]?.id ?? '')
  const a = cfg.appliances.find((x) => x.id === sel)
  const patch = (p: Partial<ApplianceSpec>) => set({ ...cfg, appliances: cfg.appliances.map((x) => (x.id === sel ? { ...x, ...p } : x)) })
  const add = (kind: ApplianceKind) => {
    const id = nextId(kind, cfg.appliances.map((x) => x.id))
    set({ ...cfg, appliances: [...cfg.appliances, { id, label: kind.toUpperCase(), kind, wall: a?.wall ?? 'back', offset: 0, ...APPLIANCE_PRESET[kind] }] })
    setSel(id)
  }
  const del = () => {
    set({ ...cfg, appliances: cfg.appliances.filter((x) => x.id !== sel) })
    setSel(cfg.appliances.find((x) => x.id !== sel)?.id ?? '')
  }
  const [kind, setKind] = useState<ApplianceKind>('dishwasher')
  return (
    <>
      <Section title="Appliances" aside={<Prov p="CFG" />}>
        <ListPicker items={cfg.appliances} sel={sel} onSel={setSel} name={(x) => x.label} />
        <div className="mt-2 flex items-center gap-1.5">
          <select value={kind} onChange={(e) => setKind(e.target.value as ApplianceKind)} className="rounded-[2px] border border-line-strong bg-ink-950 px-1.5 py-[4px] text-[12px] text-fg outline-none">
            {Object.keys(APPLIANCE_PRESET).map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <Btn onClick={() => add(kind)}>+ Add</Btn>
        </div>
        <Note>Floor-standing appliances block walking. Use the label to tell them apart.</Note>
      </Section>
      {a && (
        <Section title={a.label} aside={<Btn tone="bad" onClick={del}>Delete</Btn>}>
          <div className="flex items-center gap-2 py-[3px]">
            <span className="flex-1 text-[12.5px] text-fg-dim">Label</span>
            <input
              value={a.label}
              onChange={(e) => patch({ label: e.target.value.slice(0, 10) })}
              className="w-[92px] rounded-[2px] border border-line-strong bg-ink-950 px-1.5 py-[3px] text-right font-mono text-[12px] text-fg outline-none focus:border-cyan/70"
            />
            <span className="w-7" />
          </div>
          <SegRow label="Wall" value={a.wall} onChange={(v: WallId) => patch({ wall: v })} options={WALLS} />
          <LenRow L={L} label={a.wall === 'back' ? 'From left corner' : 'From back corner'} value={a.offset} max={wallLength(cfg, a.wall)} onChange={(v) => patch({ offset: v })} />
          <LenRow L={L} label="Width" value={a.width} min={0.1} max={2} onChange={(v) => patch({ width: v })} />
          <LenRow L={L} label="Depth" value={a.depth} min={0.1} max={1.2} onChange={(v) => patch({ depth: v })} />
          <LenRow L={L} label="Bottom height" hint="0 for anything on the floor; the underside for a hood or microwave." value={a.elevation} max={cfg.room.height} onChange={(v) => patch({ elevation: v })} />
          <LenRow L={L} label="Height" value={a.height} min={0.02} max={cfg.room.height} onChange={(v) => patch({ height: v })} />
        </Section>
      )}
    </>
  )
}

// ───────────────────────────────────────────── camera

const CAM_RES = [
  { value: '640x480', label: '640×480' },
  { value: '1280x720', label: '720p' },
  { value: '1920x1080', label: '1080p' },
  { value: '2560x1440', label: '1440p' },
]

function CameraTab() {
  const [cfg, set] = useSpec()
  const L = useLen()
  const cam = cfg.camera
  const setCam = (p: Partial<typeof cam>) => set(withCamera(cfg, { ...cam, ...p }))
  const model = useMemo(() => buildCameraModel(cam), [cam])
  const cov = useMemo(() => cameraCoverage(cfg), [cfg])
  const res = `${cam.resolution.width}x${cam.resolution.height}`
  const down = deg(Math.asin(-model.forward.z))
  const W = cfg.room
  return (
    <>
      <Section title={`Camera · ${cam.id}`} aside={<Prov p="CFG" />}>
        <Sub>lens position</Sub>
        <LenRow L={L} label="Along back wall (x)" hint="From the left wall." value={cam.position.x} max={W.width} onChange={(v) => setCam({ position: { ...cam.position, x: v } })} />
        <LenRow L={L} label="Out from back wall (y)" value={cam.position.y} max={W.depth} onChange={(v) => setCam({ position: { ...cam.position, y: v } })} />
        <LenRow L={L} label="Height" hint="Floor to the lens." value={cam.position.z} max={W.height} onChange={(v) => setCam({ position: { ...cam.position, z: v } })} />
        <Sub>aim point</Sub>
        <LenRow L={L} label="Image centre lands at x" hint="Put something on the floor, move it until it is at the centre of the camera image, then measure where it is." value={cam.target.x} min={-2} max={W.width + 2} onChange={(v) => setCam({ target: { ...cam.target, x: v } })} />
        <LenRow L={L} label="… and y" value={cam.target.y} min={-2} max={W.depth + 2} onChange={(v) => setCam({ target: { ...cam.target, y: v } })} />
        <LenRow L={L} label="… at height" hint="0 if the image centre is on the floor; use counter height if it lands on a counter." value={cam.target.z} max={W.height} onChange={(v) => setCam({ target: { ...cam.target, z: v } })} />
        <Readout label="looks down" value={down.toFixed(1)} unit="°" p="DER" />
      </Section>
      <Section title="Camera · sensor & lens" aside={<Prov p="CFG" />}>
        <Row label="Horizontal field of view" hint="From the spec sheet. Wide webcams are 90–120°. A diagonal FOV of D at 16:9 is about 0.87·D horizontally." unit="°">
          <NumInput value={cam.hfovDeg} min={20} max={160} step={1} digits={1} onChange={(v) => setCam({ hfovDeg: v })} />
        </Row>
        <SegRow
          label="Resolution"
          value={CAM_RES.some((r) => r.value === res) ? res : '1280x720'}
          options={CAM_RES}
          onChange={(v) => {
            const [w, h] = v.split('x').map(Number)
            setCam({ resolution: { width: w, height: h } })
          }}
        />
        <Row label="Frame rate" unit="fps">
          <NumInput value={cam.nominalFps} min={1} max={120} step={1} digits={0} onChange={(v) => setCam({ nominalFps: v })} />
        </Row>
        <Readout label="vertical field of view" value={model.vfovDeg.toFixed(1)} unit="°" p="DER" />
        <Readout label="focal length" value={model.fx.toFixed(0)} unit="px" p="DER" />
        <Readout label="person fully in view" value={`${Math.round(cov.full * 100)}%`} unit="floor" tone={cov.full < 0.75 ? 'warn' : 'ok'} p="DER" />
        <Note>
          Lens distortion is not modelled: very wide lenses (&gt; 110°) bend straight lines near the edges, so expect tracking to be less accurate there. Moving the camera needs the floor markers re-clicked in 09 Calibrate.
        </Note>
      </Section>
    </>
  )
}

// ───────────────────────────────────────────── projector

const PROJ_RES = [
  { value: '1280x720', label: '720p' },
  { value: '1280x800', label: 'WXGA' },
  { value: '1920x1080', label: '1080p' },
  { value: '3840x2160', label: '4K' },
]

function ProjectorTab() {
  const [cfg, set] = useSpec()
  const L = useLen()
  const p = cfg.projector
  const setP = (patch: Partial<typeof p>) => set({ ...cfg, projector: { ...p, ...patch } })
  const motorized = isMotorizedProjector(p)
  const fixedAim = fixedProjectorAim(p)
  const optics = useMemo(() => surfaceOptics(cfg), [cfg])
  const zoom = p.zoomRange ?? [p.throwRatio, p.throwRatio]
  const focus = p.focusRangeM ?? [0.5, 10]
  const res = `${p.resolution.width}x${p.resolution.height}`
  return (
    <>
      <Section title="Projector mount" aside={<Prov p="CFG" />}>
        <div role="group" aria-label="Mount type">
          <SegRow label="Mount type" value={motorized ? 'motorized' : 'fixed'}
            options={[{ value: 'fixed', label: 'Fixed' }, { value: 'motorized', label: 'Motorized' }]}
            onChange={(mountMode) => {
              if (mountMode !== p.mountMode) set({ ...cfg, projector: { ...p, mountMode } }, true)
            }} />
        </div>
        {!motorized && <>
          <Note>Set the lens direction for the 3D preview. In Projection, save corners for each cabinet you want to use from this position.</Note>
          <Row label="Fixed pan" hint="0° faces the back wall. Positive turns right." unit="°">
            <NumInput value={fixedAim.panDeg} min={-180} max={180} step={1} digits={0} onChange={(v) => setP({ fixedAim: { ...fixedAim, panDeg: v } })} />
          </Row>
          <Row label="Fixed tilt" hint="0° is level. Positive tilts down." unit="°">
            <NumInput value={fixedAim.tiltDeg} min={-89} max={89} step={1} digits={0} onChange={(v) => setP({ fixedAim: { ...fixedAim, tiltDeg: v } })} />
          </Row>
        </>}
      </Section>
      <Section title={`Projector · ${p.id}`} aside={<Prov p="CFG" />}>
        <Sub>lens position</Sub>
        <LenRow L={L} label="Along back wall (x)" value={p.position.x} max={cfg.room.width} onChange={(v) => setP({ position: { ...p.position, x: v } })} />
        <LenRow L={L} label="Out from back wall (y)" value={p.position.y} max={cfg.room.depth} onChange={(v) => setP({ position: { ...p.position, y: v } })} />
        <LenRow L={L} label="Lens height" hint="Floor to the centre of the lens." value={p.position.z} max={cfg.room.height} onChange={(v) => setP({ position: { ...p.position, z: v } })} />
        <LenRow
          L={L}
          label="… or below ceiling"
          hint="Ceiling to the lens centre (mount drop + half the projector body). Same value as lens height."
          value={cfg.room.height - p.position.z}
          max={cfg.room.height}
          onChange={(v) => setP({ position: { ...p.position, z: cfg.room.height - v } })}
        />
      </Section>
      <Section title="Projector · optics" aside={<Prov p="CFG" />}>
        <Row label="Throw ratio (current zoom)" hint="Distance ÷ image width. From the spec sheet; a zoom lens gives a range, set it to where the zoom ring is.">
          <NumInput value={p.throwRatio} min={0.2} max={5} step={0.01} digits={2} onChange={(v) => setP({ throwRatio: v })} />
        </Row>
        <Row label="Zoom range: shortest" hint="Throw ratio at full wide. Equal to the longest for a fixed lens.">
          <NumInput value={zoom[0]} min={0.2} max={zoom[1]} step={0.01} digits={2} onChange={(v) => setP({ zoomRange: [v, zoom[1]] })} />
        </Row>
        <Row label="Zoom range: longest">
          <NumInput value={zoom[1]} min={zoom[0]} max={5} step={0.01} digits={2} onChange={(v) => setP({ zoomRange: [zoom[0], v] })} />
        </Row>
        <Row label="Vertical lens shift" hint="Where the image sits relative to the lens axis, in % of half the image height. 0 = centred (most pan/tilt and pico units). Ceiling/table projectors are often 100%: the image's bottom edge is on the axis. The mount aims to compensate." unit="%">
          <NumInput value={(p.lensOffset ?? 0) * 100} min={-150} max={150} step={5} digits={0} onChange={(v) => setP({ lensOffset: v / 100 })} />
        </Row>
        <SegRow
          label="Native resolution"
          value={PROJ_RES.some((r) => r.value === res) ? res : '1280x720'}
          options={PROJ_RES}
          onChange={(v) => {
            const [w, h] = v.split('x').map(Number)
            setP({ resolution: { width: w, height: h } })
          }}
        />
        <Row label="Brightness" hint="ANSI lumens from the spec sheet. Real output in eco mode is about 70% of this." unit="lm">
          <NumInput value={p.lumens} min={20} max={10000} step={50} digits={0} onChange={(v) => setP({ lumens: v })} />
        </Row>
        <LenRow L={L} label="Focus: nearest" value={focus[0]} max={focus[1]} onChange={(v) => setP({ focusRangeM: [v, focus[1]] })} />
        <LenRow L={L} label="Focus: farthest" value={focus[1]} min={focus[0]} max={30} onChange={(v) => setP({ focusRangeM: [focus[0], v] })} />
        <Row label="Content margin" hint="Border of each door kept free of content, as % of its size." unit="%">
          <NumInput value={cfg.surfaceMargin * 100} min={0} max={25} step={1} digits={0} onChange={(v) => set({ ...cfg, surfaceMargin: v / 100 })} />
        </Row>
      </Section>
      {motorized && <Section title="Projector · pan/tilt limits" aside={<Prov p="CFG" />}>
        <Row label="Pan from" hint="0° faces the back wall; + turns toward +x (right)." unit="°">
          <NumInput value={p.panLimitDeg[0]} min={-360} max={p.panLimitDeg[1]} step={5} digits={0} onChange={(v) => setP({ panLimitDeg: [v, p.panLimitDeg[1]] })} />
        </Row>
        <Row label="Pan to" unit="°">
          <NumInput value={p.panLimitDeg[1]} min={p.panLimitDeg[0]} max={360} step={5} digits={0} onChange={(v) => setP({ panLimitDeg: [p.panLimitDeg[0], v] })} />
        </Row>
        <Row label="Tilt from" hint="0° is level; + tilts down." unit="°">
          <NumInput value={p.tiltLimitDeg[0]} min={-90} max={p.tiltLimitDeg[1]} step={5} digits={0} onChange={(v) => setP({ tiltLimitDeg: [v, p.tiltLimitDeg[1]] })} />
        </Row>
        <Row label="Tilt to" unit="°">
          <NumInput value={p.tiltLimitDeg[1]} min={p.tiltLimitDeg[0]} max={90} step={5} digits={0} onChange={(v) => setP({ tiltLimitDeg: [p.tiltLimitDeg[0], v] })} />
        </Row>
        <Row label="Slew speed" unit="°/s">
          <NumInput value={p.slewRateDegPerSec} min={5} max={720} step={5} digits={0} onChange={(v) => setP({ slewRateDegPerSec: v })} />
        </Row>
      </Section>}
      <Section title="Projector → each door" aside={<Prov p="DER" />}>
        <div className="grid grid-cols-[34px_1fr_1fr_1fr_1fr] gap-x-2 font-mono text-[11px]">
          <span className="text-fg-mute">door</span>
          <span className="text-right text-fg-mute">throw</span>
          <span className="text-right text-fg-mute">image W</span>
          <span className="text-right text-fg-mute">px/cm</span>
          <span className="text-right text-fg-mute" title="contrast with the room lights fully on">contrast</span>
          {optics.map((o) => {
            const off = !o.fits || o.coverage !== 'reachable' || !o.inFocus
            return (
              <div key={o.id} className="contents">
                <span className={off ? 'text-amber' : 'text-cyan'}>{o.label}</span>
                <span className={`tnum text-right ${o.inFocus ? 'text-fg' : 'text-amber'}`}>{L.fmt(o.throwM)}</span>
                <span className={`tnum text-right ${o.fits ? 'text-fg' : 'text-amber'}`}>{L.fmt(o.imageW)}</span>
                <span className={`tnum text-right ${o.pxPerCm < 4 ? 'text-amber' : 'text-fg'}`}>{o.pxPerCm.toFixed(1)}</span>
                <span className={`tnum text-right ${o.contrastLightsOn < 3 ? 'text-amber' : 'text-fg'}`}>{o.contrastLightsOn.toFixed(1)}:1</span>
              </div>
            )
          })}
        </div>
        <Note>{motorized ? 'Amber marks doors that are clipped, out of focus, or beyond the mount limits.' : 'Amber marks doors outside fixed coverage or focus range. Saved corners set the coverage once you start mapping.'}</Note>
      </Section>
    </>
  )
}

// ───────────────────────────────────────────── light & people

const DAYLIGHT = [
  { value: 30, label: 'No window' },
  { value: 110, label: 'Typical' },
  { value: 400, label: 'Sunny' },
]

function PeopleTab() {
  const [cfg, set] = useSpec()
  const L = useLen()
  const env = cfg.environment
  const occ = cfg.occupant
  const setEnv = (p: Partial<typeof env>) => set({ ...cfg, environment: { ...env, ...p } })
  const setOcc = (p: Partial<typeof occ>) => set({ ...cfg, occupant: { ...occ, ...p } })
  return (
    <>
      <Section title="Light at the counter" aside={<Prov p="CFG" />}>
        <Row label="Daylight, lights off" hint="Lux meter on the counter, facing up, ceiling lights off, during the day." unit="lx">
          <NumInput value={env.daylightLux} min={0} max={5000} step={10} digits={0} onChange={(v) => setEnv({ daylightLux: v })} />
        </Row>
        <div className="flex justify-end gap-1 pb-1">
          {DAYLIGHT.map((d) => (
            <Btn key={d.value} active={env.daylightLux === d.value} onClick={() => setEnv({ daylightLux: d.value })}>
              {d.label}
            </Btn>
          ))}
        </div>
        <Row label="Added by ceiling lights" hint="Reading with the lights at full brightness, minus the lights-off reading." unit="lx">
          <NumInput value={env.roomLightLux} min={0} max={5000} step={10} digits={0} onChange={(v) => setEnv({ roomLightLux: v })} />
        </Row>
        <Readout label="lights on, total" value={Math.round(env.daylightLux + env.roomLightLux)} unit="lx" p="DER" />
        <Note>Projected content competes with this light: contrast = (projector lux + room lux) ÷ room lux. Kitchens are usually 300–750 lx with the lights on.</Note>
      </Section>
      <Section title="Person using the kitchen" aside={<Prov p="CFG" />}>
        <LenRow L={L} label="Height" hint="Sizes the simulated body, its box in the camera image and the camera coverage map." value={occ.heightM} min={1} max={2.3} onChange={(v) => setOcc({ heightM: v })} />
        <LenRow L={L} label="Shoulder width" value={occ.shoulderWidthM} min={0.25} max={0.7} onChange={(v) => setOcc({ shoulderWidthM: v })} />
      </Section>
    </>
  )
}
