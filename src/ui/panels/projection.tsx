import { useMemo } from 'react'
import { DEMO_RECIPE } from '../../config/recipe'
import type { TestPattern } from '../../contracts/telemetry'
import { projectableSurfaces, surfaceFace } from '../../spatial/surfaces'
import { useApp } from '../../state/store'
import { ContentPreview, DoorView, RasterView } from '../common/OpticsViews'
import { Btn, Prov, Readout, Section, Seg, Tiles } from '../common/primitives'
import { fmt } from '../common/theme'
import { StageTitle } from './Stage'

export const PATTERNS: { value: TestPattern; label: string; title: string }[] = [
  { value: 'none', label: 'Off', title: 'Recipe content' },
  { value: 'grid', label: 'Grid', title: '5 cm physical grid: check scale with a tape' },
  { value: 'checker', label: 'Chk', title: '5 cm checkerboard for corner detection' },
  { value: 'crosshair', label: 'X', title: 'Crosshair, diagonals and 5/10/20 cm rings' },
  { value: 'colorbars', label: 'Bars', title: 'Colour bars + 11-step grey ramp' },
  { value: 'focus', label: 'Star', title: 'Siemens star for focus' },
]

export function ProjectionPanel() {
  const f = useApp((s) => s.frame)
  const cfg = useApp((s) => s.config)
  const send = useApp((s) => s.send)
  const recipe = useApp((s) => s.recipe)
  const p = f?.projector
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  const cab = cfg.cabinets.find((c) => c.id === p?.surfaceId)
  const face = cab ? surfaceFace(cab, cfg) : null
  const step = recipe?.stepIndex ?? 0

  return (
    <div>
      <Section title="Rendered content" aside={<span className="font-mono text-[10.5px] text-fg-mute">door-rectified</span>}>
        <div className="border border-line">
          <ContentPreview surfaceId={p?.surfaceId ?? null} />
        </div>
        <div className="mt-1 flex items-center gap-2 font-mono text-[11px]">
          <span className="text-fg-mute">destination</span>
          <span className="text-cyan">{p?.surfaceId ?? '∅'}</span>
          {face && (
            <span className="text-fg-dim">
              {(face.contentWidth * 100).toFixed(1)} × {(face.contentHeight * 100).toFixed(1)} cm @ z {face.center.z.toFixed(2)} m
            </span>
          )}
          <div className="flex-1" />
          <span className={p?.shutterOpen ? 'text-teal' : 'text-amber'}>{p?.shutterOpen ? '● ON AIR' : p?.slewing ? '◌ SLEWING' : '○ SHUTTER'}</span>
        </div>
      </Section>

      <Section title="Projection geometry" aside={<Prov p="DER" />}>
        <Tiles
          items={[
            { label: 'Throw', value: fmt.n(p?.throwM, 2), unit: 'm', p: 'DER' },
            { label: 'Density', value: fmt.n(p?.pxPerCm, 1), unit: 'px/cm', p: 'DER' },
            { label: 'Door illum.', value: fmt.i(p?.projectedLux), unit: 'lx', p: 'DER' },
            { label: 'Contrast', value: p ? fmt.n(p.contrastRatio, 2) : '—', unit: ':1', p: 'DER', tone: p && p.contrastRatio < 2 ? 'warn' : undefined },
          ]}
        />
        <div className="mt-2" />
        <Readout label="pan / tilt (encoder)" value={p ? `${fmt.n(p.panDeg, 2)}° / ${fmt.n(p.tiltDeg, 2)}°` : '—'} p="MEAS" />
        <Readout label="pan / tilt (target)" value={p ? `${fmt.n(p.targetPanDeg, 2)}° / ${fmt.n(p.targetTiltDeg, 2)}°` : '—'} p="DER" />
        <Readout label="slew error" value={p ? fmt.n(Math.hypot(p.targetPanDeg - p.panDeg, p.targetTiltDeg - p.tiltDeg), 2) : '—'} unit="°" p="DER" tone={p?.slewing ? 'warn' : undefined} />
        <Readout label="raster width at door" value={p ? fmt.m(p.throwM / cfg.projector.throwRatio) : '—'} unit="m" p="DER" />
        <Readout label="incidence" value={fmt.n(f?.proximity.find((e) => e.surfaceId === p?.surfaceId)?.incidenceDeg, 1)} unit="°" p="DER" />
        <Readout label="ambient (Hue + daylight)" value={fmt.i(f?.health.hue.ambientLux)} unit="lx" p="DER" />
        <Readout label="content fits raster" value={p ? (p.contentFits ? 'yes' : 'NO — clipped') : '—'} p="DER" tone={p && !p.contentFits ? 'bad' : undefined} />
        <div className="mt-1 font-mono text-[10.5px] leading-snug text-fg-mute">
          {cfg.projector.lumens} lm · throw ratio {cfg.projector.throwRatio} · {cfg.projector.resolution.width}×{cfg.projector.resolution.height} · slew {cfg.projector.slewRateDegPerSec}°/s. Contrast falls as the Hue group brightens.
        </div>
      </Section>

      <Section title="Destination" aside={<span className="font-mono text-[10.5px] text-fg-mute">{f?.selection.pinnedId ? 'pinned' : 'follows operator'}</span>}>
        <div className="grid grid-cols-4 gap-1">
          <Btn active={!f?.selection.pinnedId} onClick={() => send({ type: 'projection.pin', surfaceId: null })}>
            Follow
          </Btn>
          {faces.map((x) => (
            <Btn key={x.id} active={f?.selection.pinnedId === x.id} tone="warn" onClick={() => send({ type: 'projection.pin', surfaceId: x.id })}>
              ⌖ {x.label}
            </Btn>
          ))}
        </div>
      </Section>

      <Section title={`Recipe · ${DEMO_RECIPE.title}`} aside={<span className="font-mono text-[11px] text-teal">{step + 1}/{DEMO_RECIPE.steps.length}</span>}>
        <div className="mb-1.5 flex gap-1">
          <Btn onClick={() => send({ type: 'recipe.setStep', stepIndex: step - 1 })} disabled={step === 0}>
            ◂ Prev
          </Btn>
          <Btn onClick={() => send({ type: 'recipe.setStep', stepIndex: step + 1 })} disabled={step >= DEMO_RECIPE.steps.length - 1}>
            Next ▸
          </Btn>
        </div>
        <ol className="space-y-px">
          {DEMO_RECIPE.steps.map((s) => (
            <li key={s.index}>
              <button
                onClick={() => send({ type: 'recipe.setStep', stepIndex: s.index })}
                className={`flex w-full gap-2 px-1 py-[2px] text-left text-[12px] ${s.index === step ? 'bg-cyan/8 text-fg' : 'text-fg-mute hover:text-fg-dim'}`}
              >
                <span className="font-mono text-[11px]">{(s.index + 1).toString().padStart(2, '0')}</span>
                <span className="truncate">{s.instruction}</span>
              </button>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Test pattern" aside={<Prov p="CFG" />}>
        <Seg value={p?.testPattern ?? 'none'} options={PATTERNS} onChange={(v) => send({ type: 'projection.testPattern', pattern: v })} size="xs" />
      </Section>
    </div>
  )
}

export function ProjectionStage() {
  const surfaceId = useApp((s) => s.frame?.projector.surfaceId ?? null)
  const events = useApp((s) => s.events)
  const transitions = useMemo(() => events.filter((e) => e.kind === 'transition').slice(-6).reverse(), [events])
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col border-r border-line">
        <StageTitle aside={<span className="font-mono text-[10.5px] text-fg-mute">content quad = door corners projected into the raster (pre-warp)</span>}>projector raster</StageTitle>
        <div className="min-h-0 flex-1">
          <RasterView />
        </div>
      </div>
      <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto]">
        <div className="flex min-h-0 flex-col">
          <StageTitle aside={<span className="font-mono text-[10.5px] text-fg-mute">metres on the door plane</span>}>door plane · {surfaceId ?? '∅'}</StageTitle>
          <div className="min-h-0 flex-1">
            <DoorView surfaceId={surfaceId} />
          </div>
        </div>
        <div className="border-t border-line">
          <StageTitle>recent transitions</StageTitle>
          <div className="max-h-[92px] overflow-y-auto px-2 py-1 font-mono text-[11px]">
            {transitions.map((e) => (
              <div key={e.id} className="flex gap-2">
                <span className="tnum text-fg-mute">{fmt.clock(e.t)}</span>
                <span className="text-cyan">{e.message}</span>
                <span className="text-fg-mute">{String(e.data?.reason ?? e.data?.by ?? '')}</span>
              </div>
            ))}
            {!transitions.length && <span className="text-fg-mute">none yet</span>}
          </div>
        </div>
      </div>
    </div>
  )
}
