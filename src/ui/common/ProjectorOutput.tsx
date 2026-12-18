import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Pixel, Quad } from '../../contracts/geometry'
import { WALL_SURFACE_ID, type ProjectorSpec } from '../../contracts/kitchen'
import { PotluckOverlay } from '../../potluck-demo/PotluckOverlay'
import { rasterQuadHomography } from '../../spatial/homography'
import { isMotorizedProjector } from '../../spatial/projector'
import { initialRasterQuad, isRasterQuad, rasterMappingFor, sameRasterResolution, translateRasterQuad } from '../../spatial/rasterMapping'
import { canShowRecipe } from '../../spatial/surfaces'
import { wallWindowRasterQuad } from '../../spatial/wallSurface'
import { clamp } from '../../spatial/vec'
import { adjacentCalibrationCabinet, outputSurface, recipeOutputSurface, setRasterMapping, stepCalibrationCabinet, useProjectorOutput } from '../../state/projectorOutput'
import { app, useApp } from '../../state/store'
import { useWallWindow } from '../../state/wallWindow'
import { ProjectorVoice } from '../../voiceviz/ProjectorVoice'
import { buildContentSpec } from './content'
import { drawProjectionContent } from './projectionContent'
import { drawMappedCanvas } from './canvasWarp'
import { useContentCanvas } from './OpticsViews'
import { ProjectorAnimations } from './ProjectorAnimations'

type Resolution = ProjectorSpec['resolution']
const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left']
const FILL: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' }

export function CalibrationNavigation() {
  const cfg = useApp((s) => s.config)
  const { mode, cabinetId, draft } = useProjectorOutput()
  const surface = outputSurface(cfg, cabinetId)
  const disabled = !!draft || !adjacentCalibrationCabinet(cfg, cabinetId, 1)

  if (mode !== 'calibrate') return null
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap', fontSize: 12 }}>
      <span aria-live="polite" style={{ color: '#56c1ff' }}>{surface?.label ?? 'No projectable surfaces'}</span>
      <button type="button" title="Next cabinet (N) · Previous cabinet (Shift+N)"
        disabled={disabled}
        onClick={() => stepCalibrationCabinet(1)}
        style={{ border: '1px solid #2e4560', borderRadius: 3, background: '#0f1b29', color: '#f1f5fa', padding: '3px 8px', opacity: disabled ? 0.4 : 1 }}>
        Next cabinet →
      </button>
    </div>
  )
}

function CornerHandles({ surfaceId, corners, resolution, fullscreen }: { surfaceId: string; corners: Quad<Pixel>; resolution: Resolution; fullscreen: boolean }) {
  const drag = useRef<{ pointerId: number; index: number | null; start: Pixel; original: Quad<Pixel> } | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [focused, setFocused] = useState<number | null>(null)
  const { width, height } = resolution
  const r = Math.max(7, Math.min(width, height) * 0.018)

  useEffect(() => {
    const editor = svg.current
    if (!editor) return
    const doc = editor.ownerDocument
    const focusFirst = () => {
      if (doc.hasFocus() && !editor.contains(doc.activeElement)) {
        editor.querySelector('circle')?.focus({ preventScroll: true })
      }
    }
    focusFirst()
    if (fullscreen) doc.defaultView?.addEventListener('focus', focusFirst)
    return () => doc.defaultView?.removeEventListener('focus', focusFirst)
  }, [fullscreen])

  const nextCorners = (index: number, p: Pixel, base = corners) => {
    const next: Quad<Pixel> = [...base]
    next[index] = { u: clamp(Math.round(p.u), 0, width), v: clamp(Math.round(p.v), 0, height) }
    return isRasterQuad(next, resolution) ? next : null
  }

  const rasterPoint = (e: PointerEvent<SVGElement>): Pixel | null => {
    const editor = svg.current
    const transform = editor?.getScreenCTM()
    if (!editor || !transform) return null
    const point = editor.createSVGPoint()
    point.x = e.clientX
    point.y = e.clientY
    const p = point.matrixTransform(transform.inverse())
    return { u: p.x, v: p.y }
  }

  const begin = (e: PointerEvent<SVGElement>, index: number | null) => {
    if (e.button !== 0 || !e.isPrimary || drag.current) return
    const p = rasterPoint(e)
    if (!p) return
    drag.current = { pointerId: e.pointerId, index, start: p, original: corners }
    if (index !== null) e.currentTarget.focus({ preventScroll: true })
    svg.current?.setPointerCapture(e.pointerId)
    e.preventDefault()
  }

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const current = drag.current
    if (current?.pointerId !== e.pointerId) return
    const p = rasterPoint(e)
    if (!p) return
    const next = current.index === null
      ? translateRasterQuad(current.original, { u: p.u - current.start.u, v: p.v - current.start.v }, resolution)
      : nextCorners(current.index, p)
    if (next) useProjectorOutput.setState({ draft: { surfaceId, resolution, corners: next } })
  }

  const finish = (e: PointerEvent<SVGSVGElement>, save: boolean) => {
    if (drag.current?.pointerId !== e.pointerId) return
    drag.current = null
    const { draft } = useProjectorOutput.getState()
    if (save && draft?.surfaceId === surfaceId && sameRasterResolution(draft.resolution, resolution)) {
      setRasterMapping(surfaceId, resolution, draft.corners)
    }
    useProjectorOutput.setState({ draft: null })
  }

  return (
    <svg
      ref={svg}
      aria-label="Projector corner editor"
      viewBox={`0 0 ${width} ${height}`}
      style={{ ...FILL, touchAction: 'none' }}
      onPointerMove={move}
      onPointerUp={(e) => finish(e, true)}
      onPointerCancel={(e) => finish(e, false)}
      onLostPointerCapture={(e) => finish(e, false)}
    >
      <polygon points={corners.map(({ u, v }) => `${u},${v}`).join(' ')} fill="transparent" stroke="#fff" strokeWidth={2}
        vectorEffect="non-scaling-stroke" style={{ cursor: 'move' }} onPointerDown={(e) => begin(e, null)} />
      {corners.map(({ u, v }, index) => (
        <circle
          key={CORNERS[index]}
          role="button"
          tabIndex={0}
          aria-label={`${CORNERS[index]} corner`}
          cx={u}
          cy={v}
          r={r}
          fill={focused === index ? '#56c1ff' : '#16120a'}
          stroke={focused === index ? '#fff' : '#fbbf24'}
          strokeWidth={focused === index ? 3 : 2}
          vectorEffect="non-scaling-stroke"
          style={{ cursor: 'grab', outline: 'none' }}
          onFocus={() => setFocused(index)}
          onBlur={() => setFocused(null)}
          onPointerDown={(e) => begin(e, index)}
          onKeyDown={(e) => {
            if (e.ctrlKey || e.altKey || e.metaKey) return
            if (e.key === 'Tab') {
              const next = index + (e.shiftKey ? -1 : 1)
              if (fullscreen || (next >= 0 && next < CORNERS.length)) {
                e.preventDefault()
                e.stopPropagation()
                svg.current?.querySelectorAll('circle')[(next + CORNERS.length) % CORNERS.length]?.focus({ preventScroll: true })
              }
              return
            }
            if (e.key.toLowerCase() === 'n') {
              e.preventDefault()
              e.stopPropagation()
              if (!e.repeat && !drag.current) stepCalibrationCabinet(e.shiftKey ? -1 : 1)
              return
            }
            const step = e.shiftKey ? 10 : 1
            const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
            const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
            if (!dx && !dy) return
            e.preventDefault()
            e.stopPropagation()
            if (drag.current) return
            const base = rasterMappingFor(app.get().config, surfaceId)?.corners ?? corners
            const p = base[index]
            const next = nextCorners(index, { u: p.u + dx, v: p.v + dy }, base)
            if (next) setRasterMapping(surfaceId, resolution, next)
          }}
        >
          <title>{`${CORNERS[index]} · ${u}, ${v} px`}</title>
        </circle>
      ))}
    </svg>
  )
}

/** A native-size raster rendered in both the dashboard and the projector window. */
export function ProjectorOutput({ fullscreen = false }: { fullscreen?: boolean }) {
  const { mode, cabinetId, follow, draft } = useProjectorOutput()
  const cfg = useApp((s) => s.config)
  const trackedId = useApp((s) => s.providerStatus === 'running' ? s.frame?.selection.activeId ?? null : null)
  const shutterClosed = useApp((s) => isMotorizedProjector(s.config.projector) && s.providerKind === 'hardware' && !!s.frame?.projector.connected &&
    (s.frame.projector.slewing || !s.frame.projector.shutterOpen))
  const centre = useWallWindow((s) => s.centre)
  const { resolution } = cfg.projector
  const calibrating = mode === 'calibrate'
  const onWall = !calibrating && cfg.projectionTarget === 'wall' && !!cfg.wallSurface
  const followed = cfg.cabinets.find((c) => c.id === trackedId && canShowRecipe(c))
  const surface = calibrating ? outputSurface(cfg, cabinetId)
    : !follow ? recipeOutputSurface(cfg, cabinetId) : followed && { id: followed.id, label: followed.label, aspect: 1 }
  const target = onWall ? WALL_SURFACE_ID : surface?.id
  const active = !!target && (calibrating || (mode === 'project' && !shutterClosed))
  const surfaceId = active ? target : null
  const saved = rasterMappingFor(cfg, surfaceId)?.corners
  const initial = useMemo(() => surface && calibrating ? initialRasterQuad(resolution, surface.aspect) : null, [surface, calibrating, resolution])
  const working = draft?.surfaceId === surfaceId && sameRasterResolution(draft.resolution, resolution) ? draft.corners : null
  const corners = calibrating ? working ?? saved ?? initial : saved
  // On the wall the content goes into the window's part of the band; elsewhere it fills the mapped corners.
  const contentCorners = useMemo(() => {
    if (!corners || !onWall || !cfg.wallSurface) return corners
    return wallWindowRasterQuad(cfg.wallSurface, corners, centre ?? cfg.wallSurface.offset + cfg.wallSurface.width / 2)
  }, [corners, onWall, cfg.wallSurface, centre])
  const H = useMemo(() => contentCorners ? rasterQuadHomography(contentCorners) : null, [contentCorners])
  const content = useContentCanvas(surfaceId, 640, false, calibrating ? 'grid' : 'none')
  // Calibrating the wall band: the 5 cm grid covers the whole band, not just one window.
  const bandGrid = useMemo(() => {
    const w = cfg.wallSurface
    if (!calibrating || surfaceId !== WALL_SURFACE_ID || !w) return null
    const spec = buildContentSpec(app.get(), WALL_SURFACE_ID, false, 'grid')
    if (!spec) return null
    const canvas = document.createElement('canvas')
    const heightM = w.top - w.bottom
    canvas.width = 1280
    canvas.height = Math.max(1, Math.round((1280 * heightM) / w.width))
    const ctx = canvas.getContext('2d')
    if (ctx) drawProjectionContent(ctx, canvas.width, canvas.height, { ...spec, widthM: w.width, heightM })
    return canvas
  }, [calibrating, surfaceId, cfg.wallSurface])
  const canvas = bandGrid ?? content.canvas
  const ready = !!bandGrid || content.ready
  const out = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const ctx = out.current?.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, resolution.width, resolution.height)
    if (!H || !ready || !contentCorners) return
    drawMappedCanvas(ctx, canvas, H, contentCorners)
  }, [canvas, contentCorners, H, ready, resolution, content.version])

  return (
    <div style={{ ...FILL, background: '#000', isolation: 'isolate' }}>
      {(mode === 'project' || mode === 'blackout') && !shutterClosed && !isMotorizedProjector(cfg.projector) && <ProjectorVoice config={cfg} />}
      <canvas ref={out} aria-label="Projector output raster" role="img" width={resolution.width} height={resolution.height}
        style={{ ...FILL, display: 'block', objectFit: 'contain' }} />
      {(mode === 'project' || mode === 'blackout') && !shutterClosed && !isMotorizedProjector(cfg.projector) && <ProjectorAnimations config={cfg} />}
      {(mode === 'project' || mode === 'blackout') && !shutterClosed && !isMotorizedProjector(cfg.projector) && <PotluckOverlay config={cfg} />}
      {calibrating && surfaceId && corners && (
        <CornerHandles key={`${surfaceId}:${resolution.width}x${resolution.height}`} surfaceId={surfaceId} corners={corners} resolution={resolution} fullscreen={fullscreen} />
      )}
    </div>
  )
}

export function ProjectorOutputWindow() {
  const popup = useProjectorOutput((s) => s.popup)
  return popup ? createPortal(<FullscreenSurface />, popup.document.body) : null
}

function FullscreenSurface() {
  const root = useRef<HTMLDivElement>(null)
  const calibrating = useProjectorOutput((s) => s.mode === 'calibrate')
  const [fullscreen, setFullscreen] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const doc = root.current?.ownerDocument
    if (!doc) return
    const sync = () => setFullscreen(!!doc.fullscreenElement)
    doc.addEventListener('fullscreenchange', sync)
    return () => doc.removeEventListener('fullscreenchange', sync)
  }, [])

  const enterFullscreen = async () => {
    try {
      await root.current?.requestFullscreen()
      setError('')
    } catch {
      setError('Fullscreen is unavailable in this browser. Maximize this window on the projector display.')
    }
  }

  return (
    <div ref={root} style={{ ...FILL, background: '#000' }}>
      <ProjectorOutput fullscreen={fullscreen} />
      {(!fullscreen || calibrating) && (
        <div style={{ position: 'absolute', right: 14, top: 14, color: 'white', background: '#171717', padding: 8, font: '14px system-ui' }}>
          {!fullscreen && <button onClick={() => void enterFullscreen()}>Enter fullscreen</button>}
          {calibrating && <>
            <CalibrationNavigation />
            <div style={{ fontSize: 11, color: '#b4c2d2', marginTop: 4 }}>Tab / Shift+Tab corner · ↑ ↓ ← → move · N / Shift+N cabinet</div>
          </>}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}
