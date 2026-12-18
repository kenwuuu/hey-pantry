import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { AnimationId } from '../../animation/effects'
import { playAnimation, stopAnimation, useAnimation } from '../../animation/playback'
import { DEFAULT_PROJECTION_STYLE, RECIPE_ACCENTS, RECIPE_TEXT_SCALES, type ProjectionStyle } from '../../config/projectionStyle'
import type { TestPattern } from '../../contracts/telemetry'
import { fixedProjectorAim, isMotorizedProjector, projectorCoverage } from '../../spatial/projector'
import { initialRasterQuad, rasterMappingFor, sameRasterResolution } from '../../spatial/rasterMapping'
import { projectableSurfaces, surfaceFace, type SurfaceFace } from '../../spatial/surfaces'
import { WALL_SURFACE_ID } from '../../contracts/kitchen'
import { mappableSurfaces, openProjectorWindow, outputSurface, recipeOutputSurface, setRasterMapping, useProjectorOutput } from '../../state/projectorOutput'
import { app, useApp } from '../../state/store'
import { ContentPreview, DoorView, RasterView } from '../common/OpticsViews'
import { CalibrationNavigation, ProjectorOutput } from '../common/ProjectorOutput'
import { Btn, Prov, Readout, Section, Seg, Tiles } from '../common/primitives'
import { fmt } from '../common/theme'
import { RecipeControls } from './RecipeControls'
import { StageTitle } from './Stage'
import { Maximizable, MaximizeButton } from '../common/Maximizable'

export const PATTERNS: { value: TestPattern; label: string; title: string }[] = [
  { value: 'none', label: 'Off', title: 'Recipe content' },
  { value: 'grid', label: 'Grid', title: '5 cm physical grid: check scale with a tape' },
  { value: 'checker', label: 'Chk', title: '5 cm checkerboard for corner detection' },
  { value: 'crosshair', label: 'X', title: 'Crosshair, diagonals and 5/10/20 cm rings' },
  { value: 'colorbars', label: 'Bars', title: 'Colour bars + 11-step grey ramp' },
  { value: 'focus', label: 'Star', title: 'Siemens star for focus' },
]

function AnimationTestControls({ compact = false }: { compact?: boolean }) {
  const cfg = useApp((s) => s.config)
  const playing = useAnimation((s) => s.playback?.id)
  const mapped = mappableSurfaces(cfg).some((surface) => surface.id !== WALL_SURFACE_ID && rasterMappingFor(cfg, surface.id))
  const motorized = isMotorizedProjector(cfg.projector)
  const unavailable = motorized ? 'Cabinet animations use a fixed projector.' : !mapped ? 'Map at least one cabinet to test projector animations.' : undefined
  const play = (id: AnimationId) => {
    if (useProjectorOutput.getState().mode !== 'project') {
      useProjectorOutput.setState({ mode: 'blackout', draft: null })
    }
    playAnimation({ id, target: { kind: 'cabinets', projectableOnly: id !== 'cabinet-trace' && id !== 'cabinet-trace-individual' } })
  }

  return (
    <div className={compact ? 'flex shrink-0 gap-1' : 'mb-2 flex flex-wrap items-center gap-1'}>
      <Btn className={compact ? 'py-0.5!' : ''} active={playing === 'cabinet-trace-individual'} disabled={!!unavailable} title={unavailable ?? 'Outline every cabinet separately, including shared edges'} onClick={() => play('cabinet-trace-individual')}>Trace individual</Btn>
      <Btn className={compact ? 'py-0.5!' : ''} active={playing === 'cabinet-trace'} disabled={!!unavailable} title={unavailable ?? 'Trace the outer outline of connected cabinets'} onClick={() => play('cabinet-trace')}>Trace groups</Btn>
      <Btn className={compact ? 'py-0.5!' : ''} active={playing === 'wave'} disabled={!!unavailable} title={unavailable} onClick={() => play('wave')}>Play wave</Btn>
      <Btn className={compact ? 'py-0.5!' : ''} active={playing === 'ripple'} disabled={!!unavailable} title={unavailable} onClick={() => play('ripple')}>Play ripple</Btn>
      <Btn className={compact ? 'py-0.5!' : ''} active={playing === 'wave-hold'} disabled={!!unavailable} title={unavailable ?? 'Wave, hold the mapped faces for 3 seconds, then wipe away'} onClick={() => play('wave-hold')}>Wave + hold</Btn>
      <Btn className={compact ? 'py-0.5!' : ''} active={playing === 'ripple-hold'} disabled={!!unavailable} title={unavailable ?? 'Ripple, hold the mapped faces for 3 seconds, then wipe away'} onClick={() => play('ripple-hold')}>Ripple + hold</Btn>
      {!compact && unavailable && <p className="w-full text-[12px] text-fg-dim">{unavailable}</p>}
    </div>
  )
}

function ProjectorOutputControls({ faces }: { faces: SurfaceFace[] }) {
  const { mode, popup, cabinetId, follow } = useProjectorOutput(useShallow(({ mode, popup, cabinetId, follow }) => ({ mode, popup, cabinetId, follow })))
  const cfg = useApp((s) => s.config)
  const trackedId = useApp((s) => s.providerStatus === 'running' ? s.frame?.selection.activeId ?? null : null)
  const [blocked, setBlocked] = useState(false)
  const { resolution } = cfg.projector
  const surfaces = mappableSurfaces(cfg)
  const cab = outputSurface(cfg, cabinetId)
  const selectedMapping = rasterMappingFor(cfg, cab?.id ?? null)
  const mapped = surfaces.filter((f) => rasterMappingFor(cfg, f.id)).length
  const onWall = cfg.projectionTarget === 'wall' && !!cfg.wallSurface
  const activeFace = onWall
    ? surfaces.find((f) => f.id === WALL_SURFACE_ID)
    : mode === 'project' && follow ? faces.find((f) => f.id === trackedId) : mode === 'project' ? recipeOutputSurface(cfg, cabinetId) : cab
  const animationOnly = !!cab && !onWall && !recipeOutputSurface(cfg, cab.id)
  const activeMapping = rasterMappingFor(cfg, activeFace?.id ?? null)

  return (
    <Section title="Projector output" aside={<span>{mapped}/{surfaces.length} mapped</span>}>
      <div className="mb-2 flex items-center justify-between gap-2 text-[12px] text-fg-dim">
        <span title="Try both: the recipe on the cabinet door nearest you, or in a window that glides along the back wall in front of you.">Show recipe on</span>
        <Seg size="sm" value={onWall ? 'wall' : 'doors'} onChange={(v) => app.setConfig({ ...cfg, projectionTarget: v })}
          options={[{ value: 'doors', label: 'Doors' }, { value: 'wall', label: 'Back wall', title: cfg.wallSurface ? undefined : 'Set up the wall band in Kitchen → Wall' }]} />
      </div>
      {onWall && <p className="mb-2 text-[12px] text-fg-dim">The window follows you along the wall band and stops at its ends. Map the band once below.</p>}
      {animationOnly && <p className="mb-2 text-[12px] text-amber">{cab.label} is set to animations only. Map it for animations and voice feedback; the recipe never shows on it.</p>}
      <div className="mb-2 flex flex-wrap gap-1">
        <Btn onClick={() => setBlocked(!openProjectorWindow())}>{popup ? 'Focus projector window' : 'Open projector window'}</Btn>
        {mode && <Btn onClick={() => useProjectorOutput.setState({ mode: null, draft: null })}>Stop output</Btn>}
      </div>
      {blocked && <p role="alert" className="mb-2 text-[12px] text-amber">Allow pop-ups for this page, then open the projector window again.</p>}
      {!popup && mode === 'project' && <p className="mb-2 text-[12px] text-fg-dim">Open the projector window to resume playback with your saved layout.</p>}
      <label className="mb-2 flex items-center justify-between gap-2 text-[12px] text-fg-dim">
        Surface to map
        <select className="min-w-24 rounded-[3px] border border-line-strong bg-ink-950 px-2 py-1 text-fg" value={cab?.id ?? ''}
          disabled={!surfaces.length} onChange={(e) => useProjectorOutput.setState({ cabinetId: e.target.value, draft: null })}>
          {!surfaces.length && <option value="">No projectable surfaces</option>}
          {surfaces.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
      </label>
      <div className="mb-2 flex flex-wrap gap-1">
        <Btn active={mode === 'calibrate'} disabled={!cab} onClick={() => useProjectorOutput.setState({ mode: 'calibrate', draft: null })}>Edit corners</Btn>
        <Btn active={mode === 'project'} disabled={!mapped} onClick={() => useProjectorOutput.setState({ mode: 'project', draft: null })}>Project recipe</Btn>
        <Btn active={mode === 'blackout'} onClick={() => {
          stopAnimation()
          useProjectorOutput.setState({ mode: 'blackout', draft: null })
        }}>Blackout</Btn>
      </div>
      <AnimationTestControls />
      <label className="flex items-center gap-2 text-[12px] text-fg-dim">
        <input type="checkbox" checked={follow} disabled={onWall} onChange={(e) => useProjectorOutput.setState({ follow: e.target.checked })} />
        Follow cabinet selection during playback
      </label>
      {mode === 'calibrate' && cab && (
        <div className="mt-2 space-y-2">
          <p className="text-[12px] text-fg-dim">{cab.id === WALL_SURFACE_ID
            ? 'Drag each corner onto the corners of the wall band (mark them with tape). The window glides inside this area. Edits save on release.'
            : 'Drag the grid to move it or drag each corner to fit the cabinet. Edits save on release.'}</p>
          <p className="text-[12px] text-fg-dim">Tab / Shift+Tab selects a corner. Arrow keys move it 1 pixel (Shift moves 10). N / Shift+N moves between cabinets.</p>
          <div className="flex items-center gap-2">
            {selectedMapping ? (
              <>
                <span className="text-[12px] text-teal">Corners saved</span>
                <Btn onClick={() => {
                  useProjectorOutput.setState({ draft: null })
                  setRasterMapping(cab.id, resolution, null)
                }}>Clear corners</Btn>
              </>
            ) : (
              <Btn onClick={() => setRasterMapping(cab.id, resolution, initialRasterQuad(resolution, cab.aspect))}>Use these corners</Btn>
            )}
          </div>
        </div>
      )}
      {mode === 'project' && !activeMapping && (
        <p role="status" className="mt-2 text-[12px] text-amber">
          {activeFace ? `Map ${activeFace.label} at ${resolution.width} × ${resolution.height} to display a recipe.` : 'Waiting for a cabinet selection.'}
        </p>
      )}
      {mode === 'calibrate' && cab && !selectedMapping && cfg.rasterMappings?.some((m) => m.surfaceId === cab.id && !sameRasterResolution(m.resolution, resolution)) && (
        <p className="mt-2 text-[12px] text-amber">This cabinet has saved corners at a different raster resolution.</p>
      )}
    </Section>
  )
}

function RecipeStyleControls({ surfaceId }: { surfaceId: string | null }) {
  const style = useApp((s) => s.projectionStyle)
  const update = (patch: Partial<ProjectionStyle>) => app.setProjectionStyle({ ...app.get().projectionStyle, ...patch })
  const select = 'w-full rounded-[3px] border border-line-strong bg-ink-950 px-2 py-1 text-fg'
  return (
    <Section title="Recipe style" aside={<Btn onClick={() => app.setProjectionStyle(DEFAULT_PROJECTION_STYLE)}>Reset</Btn>}>
      <div className="grid grid-cols-2 gap-2 text-[12px] text-fg-dim">
        <label className="space-y-1">
          <span>Instruction font</span>
          <select className={select} value={style.font} onChange={(e) => update({ font: e.target.value as ProjectionStyle['font'] })}>
            <option value="sans">Sans serif</option>
            <option value="mono">Monospace</option>
          </select>
        </label>
        <label className="space-y-1">
          <span>Instruction size</span>
          <select className={select} value={style.textScale} onChange={(e) => {
            const scale = RECIPE_TEXT_SCALES.find((value) => String(value) === e.target.value)
            if (scale !== undefined) update({ textScale: scale })
          }}>
            {RECIPE_TEXT_SCALES.map((scale) => <option key={scale} value={scale}>{Math.round(scale * 100)}%</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span>Accent color</span>
          <select className={`${select} capitalize`} value={style.accent} onChange={(e) => update({ accent: e.target.value as ProjectionStyle['accent'] })}>
            {Object.keys(RECIPE_ACCENTS).map((accent) => <option key={accent} value={accent}>{accent}</option>)}
          </select>
        </label>
        <div className="flex flex-col justify-end gap-1.5 pb-0.5">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={style.showIngredients} onChange={(e) => update({ showIngredients: e.target.checked })} />
            Ingredients
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={style.showTimer} onChange={(e) => update({ showTimer: e.target.checked })} />
            Timer cue
          </label>
        </div>
      </div>
      <div className="mt-2 border border-line">
        <ContentPreview surfaceId={surfaceId} recipePreview />
      </div>
    </Section>
  )
}

export function ProjectionPanel() {
  const f = useApp((s) => s.frame)
  const cfg = useApp((s) => s.config)
  const send = useApp((s) => s.send)
  const live = useApp((s) => s.providerKind === 'hardware')
  const p = f?.projector
  const motorized = isMotorizedProjector(cfg.projector)
  const previewOnly = live && (!motorized || !p?.connected)
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  const coverage = projectorCoverage(cfg, faces)
  const fixedAim = fixedProjectorAim(cfg.projector)
  const cab = cfg.cabinets.find((c) => c.id === p?.surfaceId)
  const face = cab ? surfaceFace(cab, cfg) : null

  return (
    <div>
      <ProjectorOutputControls faces={faces} />
      <RecipeControls />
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
          <span className={previewOnly ? 'text-fg-mute' : p?.shutterOpen ? 'text-teal' : 'text-amber'}>
            {previewOnly ? 'RASTER PREVIEW' : p?.shutterOpen ? '● ON AIR' : motorized ? p?.slewing ? '◌ SLEWING' : '○ SHUTTER' : 'IDLE'}
          </span>
        </div>
      </Section>

      <RecipeStyleControls surfaceId={p?.surfaceId ?? faces[0]?.id ?? null} />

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
        {motorized ? <>
          <Readout label="pan / tilt (encoder)" value={p ? `${fmt.n(p.panDeg, 2)}° / ${fmt.n(p.tiltDeg, 2)}°` : '—'} p="MEAS" />
          <Readout label="pan / tilt (target)" value={p ? `${fmt.n(p.targetPanDeg, 2)}° / ${fmt.n(p.targetTiltDeg, 2)}°` : '—'} p="DER" />
          <Readout label="slew error" value={p ? fmt.n(Math.hypot(p.targetPanDeg - p.panDeg, p.targetTiltDeg - p.tiltDeg), 2) : '—'} unit="°" p="DER" tone={p?.slewing ? 'warn' : undefined} />
        </> : <Readout label="fixed pan / tilt" value={`${fmt.n(fixedAim.panDeg, 1)}° / ${fmt.n(fixedAim.tiltDeg, 1)}°`} p="CFG" />}
        <Readout label="raster width at door" value={p ? fmt.m(p.throwM / cfg.projector.throwRatio) : '—'} unit="m" p="DER" />
        <Readout label="incidence" value={fmt.n(f?.proximity.find((e) => e.surfaceId === p?.surfaceId)?.incidenceDeg, 1)} unit="°" p="DER" />
        <Readout label="ambient (Hue + daylight)" value={fmt.i(f?.health.hue.ambientLux)} unit="lx" p="DER" />
        <Readout label="content fits raster" value={p?.surfaceId ? (p.contentFits ? 'yes' : 'NO — clipped') : '—'} p="DER" tone={p?.surfaceId && !p.contentFits ? 'bad' : undefined} />
        <div className="mt-1 font-mono text-[10.5px] leading-snug text-fg-mute">
          {cfg.projector.lumens} lm · throw ratio {cfg.projector.throwRatio} · {cfg.projector.resolution.width}×{cfg.projector.resolution.height}{motorized ? ` · slew ${cfg.projector.slewRateDegPerSec}°/s` : ''}
        </div>
      </Section>

      <Section title="Destination" aside={<span className="font-mono text-[10.5px] text-fg-mute">{f?.selection.pinnedId ? 'pinned' : 'follows operator'}</span>}>
        <div className="grid grid-cols-4 gap-1">
          <Btn active={!f?.selection.pinnedId} onClick={() => send({ type: 'projection.pin', surfaceId: null })}>
            Follow
          </Btn>
          {faces.map((x) => {
            const unavailable = !motorized && coverage.get(x.id)?.status !== 'reachable'
            return <Btn key={x.id} active={f?.selection.pinnedId === x.id} tone="warn" disabled={unavailable}
              title={unavailable ? 'Outside fixed projector coverage' : undefined} onClick={() => send({ type: 'projection.pin', surfaceId: x.id })}>
              ⌖ {x.label}
            </Btn>
          })}
        </div>
      </Section>

      <Section title="Test pattern" aside={<Prov p="CFG" />}>
        <Seg value={p?.testPattern ?? 'none'} options={PATTERNS} onChange={(v) => send({ type: 'projection.testPattern', pattern: v })} size="xs" />
      </Section>
    </div>
  )
}

export function ProjectionStage() {
  const modelSurfaceId = useApp((s) => s.frame?.projector.surfaceId ?? null)
  const cfg = useApp((s) => s.config)
  const maximized = useApp((s) => s.maximized === 'raster')
  const trackedId = useApp((s) => s.providerStatus === 'running' ? s.frame?.selection.activeId ?? null : null)
  const { mode, cabinetId, follow } = useProjectorOutput(useShallow(({ mode, cabinetId, follow }) => ({ mode, cabinetId, follow })))
  const outputSurfaceId = mode === 'project' && cfg.projectionTarget === 'wall' && cfg.wallSurface ? WALL_SURFACE_ID
    : mode === 'project' && follow ? trackedId : mode === 'project' ? recipeOutputSurface(cfg, cabinetId)?.id ?? null : outputSurface(cfg, cabinetId)?.id ?? null
  const surfaceId = mode === 'blackout' ? null : mode ? outputSurfaceId : modelSurfaceId
  const events = useApp((s) => s.events)
  const transitions = useMemo(() => events.filter((e) => e.kind === 'transition').slice(-6).reverse(), [events])
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <Maximizable id="raster" className="flex min-h-0 flex-col border-r border-line">
        <StageTitle action={<>
          {mode === 'calibrate' ? <CalibrationNavigation /> : (
            <button type="button" disabled={!outputSurface(cfg, cabinetId)}
              className="shrink-0 rounded-[3px] border border-line-strong bg-ink-850 px-2 py-0.5 text-[11px] text-fg-dim hover:text-fg disabled:opacity-40"
              onClick={() => useProjectorOutput.setState({ mode: 'calibrate', draft: null })}>Edit mapping</button>
          )}
          {maximized && <AnimationTestControls compact />}
          <MaximizeButton id="raster" />
        </>} aside={<span className="font-mono text-[10.5px] text-fg-mute" title="Tab / Shift+Tab selects a corner. Arrow keys nudge it. N / Shift+N changes cabinets.">{mode === 'calibrate' ? 'Tab corner · ↑ ↓ ← → move · N / Shift+N cabinet' : mode ? 'projector window' : 'content quad = door corners projected into the raster (pre-warp)'}</span>}>projector raster</StageTitle>
        <div className="relative min-h-0 flex-1">
          {mode ? <ProjectorOutput fullscreen={maximized} /> : <RasterView />}
        </div>
      </Maximizable>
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
