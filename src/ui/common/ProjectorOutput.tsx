import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Pixel, Quad } from '../../contracts/geometry'
import type { ProjectorSpec } from '../../contracts/kitchen'
import { rasterQuadHomography } from '../../spatial/homography'
import { isMotorizedProjector } from '../../spatial/projector'
import { initialRasterQuad, isRasterQuad, rasterMappingFor, sameRasterResolution, translateRasterQuad } from '../../spatial/rasterMapping'
import { canProject, surfaceFace } from '../../spatial/surfaces'
import { clamp } from '../../spatial/vec'
import { outputCabinet, setRasterMapping, useProjectorOutput } from '../../state/projectorOutput'
import { useApp } from '../../state/store'
import { drawHomographyWarp, useContentCanvas } from './OpticsViews'

type Resolution = ProjectorSpec['resolution']
const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left']
const FILL: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' }

function CornerHandles({ surfaceId, corners, resolution }: { surfaceId: string; corners: Quad<Pixel>; resolution: Resolution }) {
  const drag = useRef<{ pointerId: number; index: number | null; start: Pixel; original: Quad<Pixel> } | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const { width, height } = resolution
  const r = Math.max(7, Math.min(width, height) * 0.018)

  const nextCorners = (index: number, p: Pixel) => {
    const next: Quad<Pixel> = [...corners]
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
          fill="#16120a"
          stroke="#fbbf24"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          style={{ cursor: 'grab' }}
          onPointerDown={(e) => begin(e, index)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 1
            const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
            const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
            if (!dx && !dy) return
            e.preventDefault()
            const next = nextCorners(index, { u: u + dx, v: v + dy })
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
export function ProjectorOutput() {
  const { mode, cabinetId, follow, draft } = useProjectorOutput()
  const cfg = useApp((s) => s.config)
  const trackedId = useApp((s) => s.providerStatus === 'running' ? s.frame?.selection.activeId ?? null : null)
  const shutterClosed = useApp((s) => isMotorizedProjector(s.config.projector) && s.providerKind === 'hardware' && !!s.frame?.projector.connected &&
    (s.frame.projector.slewing || !s.frame.projector.shutterOpen))
  const { resolution } = cfg.projector
  const calibrating = mode === 'calibrate'
  const cab = calibrating || !follow
    ? outputCabinet(cfg, cabinetId)
    : cfg.cabinets.find((c) => c.id === trackedId && canProject(c))
  const active = !!cab && (calibrating || (mode === 'project' && !shutterClosed))
  const surfaceId = active ? cab.id : null
  const saved = rasterMappingFor(cfg, surfaceId)?.corners
  const initial = useMemo(() => {
    if (!cab || !calibrating) return null
    const face = surfaceFace(cab, cfg)
    return initialRasterQuad(resolution, face.contentWidth / face.contentHeight)
  }, [cab, calibrating, cfg, resolution])
  const working = draft?.surfaceId === surfaceId && sameRasterResolution(draft.resolution, resolution) ? draft.corners : null
  const corners = calibrating ? working ?? saved ?? initial : saved
  const H = useMemo(() => corners ? rasterQuadHomography(corners) : null, [corners])
  const { canvas, version, ready } = useContentCanvas(surfaceId, 640, false, calibrating ? 'grid' : 'none')
  const out = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const ctx = out.current?.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, resolution.width, resolution.height)
    if (!H || !ready || !corners) return
    ctx.save()
    ctx.beginPath()
    corners.forEach(({ u, v }, i) => i ? ctx.lineTo(u, v) : ctx.moveTo(u, v))
    ctx.closePath()
    ctx.clip()
    drawHomographyWarp(ctx, canvas, H)
    ctx.restore()
  }, [canvas, corners, H, ready, resolution, version])

  return (
    <div style={{ ...FILL, background: '#000' }}>
      <canvas ref={out} aria-label="Projector output raster" role="img" width={resolution.width} height={resolution.height}
        style={{ ...FILL, display: 'block', objectFit: 'contain' }} />
      {calibrating && surfaceId && corners && (
        <CornerHandles key={`${surfaceId}:${resolution.width}x${resolution.height}`} surfaceId={surfaceId} corners={corners} resolution={resolution} />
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
      <ProjectorOutput />
      {!fullscreen && (
        <div style={{ position: 'absolute', right: 14, top: 14, color: 'white', background: '#171717', padding: 8, font: '14px system-ui' }}>
          <button onClick={() => void enterFullscreen()}>Enter fullscreen</button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}
