import { useEffect, useMemo, useRef, useState } from 'react'
import type { Mat3, Pixel, Vec2, Vec3 } from '../../contracts/geometry'
import type { KitchenConfig } from '../../contracts/kitchen'
import { buildCameraModel, projectPoint, type CameraModel } from '../../spatial/camera'
import { estimateHomography, floorToPixel, invert3 } from '../../spatial/homography'
import { applianceBox, cabinetFootprint, countertopBox } from '../../spatial/surfaces'
import { v3 } from '../../spatial/vec'
import { httpBaseFromWs, webcam } from '../../state/runtime'
import { app, useApp } from '../../state/store'
import { C } from './theme'

interface Derived {
  cfg: KitchenConfig
  cam: CameraModel
  H: Mat3 | null
  Hinv: Mat3 | null
}

function derive(cfg: KitchenConfig): Derived {
  const cam = buildCameraModel(cfg.camera)
  const H = estimateHomography(
    cfg.floorCalibration.map((p) => ({ x: p.image.u, y: p.image.v })),
    cfg.floorCalibration.map((p) => p.floor),
  )
  return { cfg, cam, H, Hinv: H ? invert3(H) : null }
}

/** Calibrated (operator) homography: image → floor. */
export function useCalibratedHomography() {
  const cfg = useApp((s) => s.config)
  return useMemo(() => derive(cfg), [cfg])
}

/**
 * Camera image with the vision pipeline's overlays. In simulation the image
 * itself is a wireframe render through the camera model (labelled SIM); in
 * live mode it is the backend's MJPEG stream.
 */
export function CameraFeed({ markers = false, editable = false, grid = true }: { markers?: boolean; editable?: boolean; grid?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const kind = useApp((s) => s.providerKind)
  const running = useApp((s) => s.providerStatus === 'running')
  const live = kind === 'hardware' || kind === 'webcam'
  const videoRef = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.srcObject = kind === 'webcam' && running ? webcam?.stream ?? null : null
    if (v.srcObject) void v.play().catch(() => {})
  }, [kind, running])
  const liveUrl = useApp((s) => s.liveUrl)
  const derivedRef = useRef<Derived>(derive(app.get().config))
  const cfg = useApp((s) => s.config)
  const [box, setBox] = useState({ x: 0, y: 0, w: 1, h: 1 })
  const opts = useRef({ markers, editable, grid, live })
  opts.current = { markers, editable, grid, live }
  const dragging = useRef<string | null>(null)
  const pickId = useApp((s) => s.floorPickId)

  useEffect(() => {
    derivedRef.current = derive(cfg)
  }, [cfg])

  useEffect(() => {
    const canvas = canvasRef.current!
    const wrap = wrapRef.current!
    let raf = 0
    let lastSeq = -1
    let size = { w: 0, h: 0 }
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect()
      size = { w: r.width, h: r.height }
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.round(r.width * dpr)
      canvas.height = Math.round(r.height * dpr)
      lastSeq = -1
    })
    ro.observe(wrap)
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const s = app.get()
      const seq = (s.frame?.seq ?? 0) + (dragging.current ? Math.random() : 0)
      if (seq === lastSeq && !dragging.current) return
      lastSeq = seq
      const d = derivedRef.current
      const { width: IW, height: IH } = d.cfg.camera.resolution
      const scale = Math.min(size.w / IW, size.h / IH)
      const ox = (size.w - IW * scale) / 2
      const oy = (size.h - IH * scale) / 2
      setBox((b) => (b.x !== ox || b.y !== oy || b.w !== IW * scale ? { x: ox, y: oy, w: IW * scale, h: IH * scale } : b))
      const ctx = canvas.getContext('2d')!
      const dpr = window.devicePixelRatio || 1
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, size.w, size.h)
      ctx.save()
      ctx.translate(ox, oy)
      ctx.scale(scale, scale)
      ctx.beginPath()
      ctx.rect(0, 0, IW, IH)
      ctx.clip()
      renderFeed(ctx, d, scale, opts.current)
      ctx.restore()
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  const toImage = (e: React.PointerEvent): Pixel => {
    const r = wrapRef.current!.getBoundingClientRect()
    const { width: IW } = app.get().config.camera.resolution
    const sc = box.w / IW
    return { u: (e.clientX - r.left - box.x) / sc, v: (e.clientY - r.top - box.y) / sc }
  }

  return (
    <div
      ref={wrapRef}
      className={`relative h-full w-full overflow-hidden bg-ink-950 ${editable && pickId ? 'cursor-crosshair' : ''}`}
      onPointerDown={(e) => {
        if (!editable) return
        const p = toImage(e)
        const pick = app.get().floorPickId
        if (pick) {
          // guided setup: this click is where the named marker is in the image
          const cfg = app.get().config
          const { width: IW, height: IH } = cfg.camera.resolution
          if (p.u < 0 || p.v < 0 || p.u > IW || p.v > IH) return
          const image = { u: +p.u.toFixed(1), v: +p.v.toFixed(1) }
          app.setConfig({ ...cfg, floorCalibration: cfg.floorCalibration.map((m) => (m.id === pick ? { ...m, image } : m)) })
          app.set({ floorPickId: null, calibrationMarkerId: pick })
          return
        }
        const sc = box.w / app.get().config.camera.resolution.width
        const hit = app.get().config.floorCalibration.find((m) => Math.hypot(m.image.u - p.u, m.image.v - p.v) < 14 / sc)
        if (hit) {
          dragging.current = hit.id
          app.set({ calibrationMarkerId: hit.id })
          ;(e.target as Element).setPointerCapture(e.pointerId)
        }
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return
        const p = toImage(e)
        const cfg = app.get().config
        app.set({ config: { ...cfg, floorCalibration: cfg.floorCalibration.map((m) => (m.id === dragging.current ? { ...m, image: { u: +p.u.toFixed(1), v: +p.v.toFixed(1) } } : m)) } })
      }}
      onPointerUp={() => {
        if (dragging.current) {
          dragging.current = null
          const cfg = app.get().config
          app.setConfig(app.get().providerKind === 'simulation' ? cfg : { ...cfg, floorCalibrationMeasured: true })
          app.pushEvent({ id: `cal-${Date.now()}`, t: app.get().frame?.t ?? 0, wallMs: Date.now(), kind: 'calibration', level: 'info', source: 'ui.calibration', message: 'Floor marker moved; homography re-estimated' })
        }
      }}
    >
      {kind === 'webcam' && (
        <video ref={videoRef} muted playsInline className="absolute object-fill opacity-90" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
      )}
      {kind === 'hardware' && (
        <img
          src={`${httpBaseFromWs(liveUrl)}/stream/${cfg.camera.id}.mjpg`}
          alt=""
          className="absolute object-fill opacity-90"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
          onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
        />
      )}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {editable && pickId && (
        <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-[3px] border border-cyan/50 bg-ink-900/85 px-3 py-1.5 text-[12.5px] text-fg backdrop-blur">
          Click tape <b className="font-mono">{pickId}</b> in the image
        </div>
      )}
    </div>
  )
}

function seg(ctx: CanvasRenderingContext2D, cam: CameraModel, a: Vec3, b: Vec3) {
  // clip against the near plane by bisection so edges behind the camera don't explode
  let pa = projectPoint(cam, a)
  let pb = projectPoint(cam, b)
  if (!pa && !pb) return
  if (!pa || !pb) {
    let lo = pa ? a : b
    let hi = pa ? b : a
    for (let i = 0; i < 18; i++) {
      const m = v3((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2)
      if (projectPoint(cam, m)) lo = m
      else hi = m
    }
    if (pa) pb = projectPoint(cam, lo)
    else pa = projectPoint(cam, lo)
  }
  if (!pa || !pb) return
  ctx.moveTo(pa.u, pa.v)
  ctx.lineTo(pb.u, pb.v)
}

function boxEdges(ctx: CanvasRenderingContext2D, cam: CameraModel, min: Vec3, max: Vec3) {
  prismEdges(ctx, cam, [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }], min.z, max.z)
}

function prismEdges(ctx: CanvasRenderingContext2D, cam: CameraModel, footprint: Vec2[], bottom: number, top: number) {
  for (const [i, a] of footprint.entries()) {
    const b = footprint[(i + 1) % footprint.length]
    const lo = v3(a.x, a.y, bottom)
    const hi = v3(a.x, a.y, top)
    seg(ctx, cam, lo, v3(b.x, b.y, bottom))
    seg(ctx, cam, hi, v3(b.x, b.y, top))
    seg(ctx, cam, lo, hi)
  }
}

function renderFeed(ctx: CanvasRenderingContext2D, d: Derived, scale: number, o: { markers: boolean; editable: boolean; grid: boolean; live: boolean }) {
  const s = app.get()
  const f = s.frame
  const { cfg, cam } = d
  const { width: IW, height: IH } = cfg.camera.resolution
  const px = 1 / scale // one screen pixel in image units
  const { width: W, depth: D, height: RH } = cfg.room

  if (!o.live) {
    const g = ctx.createLinearGradient(0, 0, 0, IH)
    g.addColorStop(0, '#0d1217')
    g.addColorStop(1, '#090c10')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, IW, IH)
    // scene: room shell, true floor grid, fixtures (SIM render)
    ctx.lineWidth = px
    ctx.strokeStyle = '#1f2a33'
    ctx.beginPath()
    for (let x = 0; x <= W + 1e-6; x += 0.5) seg(ctx, cam, v3(x, 0, 0), v3(x, D, 0))
    for (let y = 0; y <= D + 1e-6; y += 0.5) seg(ctx, cam, v3(0, y, 0), v3(W, y, 0))
    ctx.stroke()
    ctx.strokeStyle = '#2c3843'
    ctx.beginPath()
    boxEdges(ctx, cam, v3(0, 0, 0), v3(W, D, RH))
    ctx.stroke()
    ctx.strokeStyle = '#3d4b57'
    ctx.beginPath()
    for (const c of cfg.cabinets) {
      prismEdges(ctx, cam, cabinetFootprint(c, cfg.room.width), c.elevation, c.elevation + c.height)
    }
    for (const a of cfg.appliances) {
      const b = applianceBox(a, cfg)
      boxEdges(ctx, cam, b.min, b.max)
    }
    for (const ct of cfg.countertops) {
      const b = countertopBox(ct, cfg)
      boxEdges(ctx, cam, b.min, b.max)
    }
    ctx.stroke()
    // body silhouette (convex hull of the projected cylinder)
    if (f?.truth) {
      const p = f.truth.position
      const pts: Pixel[] = []
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2
        for (const z of [0, cfg.occupant.heightM * 0.58, cfg.occupant.heightM]) {
          const q = projectPoint(cam, v3(p.x + Math.cos(a) * cfg.occupant.shoulderWidthM / 2, p.y + Math.sin(a) * cfg.occupant.shoulderWidthM / 2, z))
          if (q) pts.push(q)
        }
      }
      const hull = convexHull(pts)
      if (hull.length > 2) {
        ctx.fillStyle = '#b69cff1f'
        ctx.strokeStyle = '#b69cff66'
        ctx.beginPath()
        hull.forEach((q, i) => (i ? ctx.lineTo(q.u, q.v) : ctx.moveTo(q.u, q.v)))
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
      }
    }
  }

  // calibrated floor grid (EST mapping). Divergence from the true grid = calibration error.
  if (o.grid && d.Hinv) {
    ctx.strokeStyle = '#2dd4bf40'
    ctx.lineWidth = px
    ctx.setLineDash([4 * px, 4 * px])
    ctx.beginPath()
    const line = (ax: number, ay: number, bx: number, by: number) => {
      const N = 12
      let first = true
      for (let k = 0; k <= N; k++) {
        const q = floorToPixel(d.Hinv!, { x: ax + ((bx - ax) * k) / N, y: ay + ((by - ay) * k) / N })
        if (!q || Math.abs(q.u) > 1e4 || Math.abs(q.v) > 1e4) {
          first = true
          continue
        }
        if (first) ctx.moveTo(q.u, q.v)
        else ctx.lineTo(q.u, q.v)
        first = false
      }
    }
    for (let x = 0; x <= W + 1e-6; x += 0.5) line(x, 0, x, D)
    for (let y = 0; y <= D + 1e-6; y += 0.5) line(0, y, W, y)
    ctx.stroke()
    ctx.setLineDash([])
  }

  // calibration markers
  if (o.markers) {
    const sel = s.calibrationMarkerId
    for (const m of cfg.floorCalibration) {
      const isSel = m.id === sel
      ctx.strokeStyle = isSel ? C.amber : C.violet
      ctx.lineWidth = 1.5 * px
      const r = 9 * px
      ctx.beginPath()
      ctx.moveTo(m.image.u - r, m.image.v)
      ctx.lineTo(m.image.u + r, m.image.v)
      ctx.moveTo(m.image.u, m.image.v - r)
      ctx.lineTo(m.image.u, m.image.v + r)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(m.image.u, m.image.v, r * 0.6, 0, Math.PI * 2)
      ctx.stroke()
      // residual: where the calibrated mapping puts this marker's floor point
      if (d.Hinv) {
        const q = floorToPixel(d.Hinv, m.floor)
        if (q) {
          ctx.strokeStyle = C.rose
          ctx.beginPath()
          ctx.moveTo(m.image.u, m.image.v)
          ctx.lineTo(m.image.u + (q.u - m.image.u) * 10, m.image.v + (q.v - m.image.v) * 10)
          ctx.stroke()
        }
      }
      ctx.fillStyle = isSel ? C.amber : C.violet
      ctx.font = `${11 * px}px "IBM Plex Mono", ui-monospace, monospace`
      ctx.fillText(`${m.id} (${m.floor.x.toFixed(2)}, ${m.floor.y.toFixed(2)})`, m.image.u + r * 1.2, m.image.v - r * 0.8)
    }
  }

  // detections (MEAS) and track (EST)
  if (f) {
    for (const det of f.detections) {
      const { u0, v0, u1, v1 } = det.bbox
      const below = det.confidence < cfg.tracking.minConfidence
      ctx.strokeStyle = below ? C.amber : C.cyan
      ctx.lineWidth = 1.5 * px
      ctx.strokeRect(u0, v0, u1 - u0, v1 - v0)
      // corner ticks
      const t = 12 * px
      ctx.lineWidth = 3 * px
      ctx.beginPath()
      for (const [x, y, sx, sy] of [[u0, v0, 1, 1], [u1, v0, -1, 1], [u1, v1, -1, -1], [u0, v1, 1, -1]]) {
        ctx.moveTo(x, y + sy * t)
        ctx.lineTo(x, y)
        ctx.lineTo(x + sx * t, y)
      }
      ctx.stroke()
      const label = `person #${f.track.id ?? '—'}  ${det.confidence.toFixed(3)}`
      ctx.font = `600 ${12 * px}px "IBM Plex Mono", ui-monospace, monospace`
      const tw = ctx.measureText(label).width
      ctx.fillStyle = below ? C.amber : C.cyan
      ctx.fillRect(u0 - 0.75 * px, v0 - 16 * px, tw + 8 * px, 16 * px)
      ctx.fillStyle = '#000'
      ctx.fillText(label, u0 + 4 * px, v0 - 4 * px)
      ctx.font = `${10.5 * px}px "IBM Plex Mono", ui-monospace, monospace`
      ctx.fillStyle = C.dim
      ctx.fillText(`${Math.round(u1 - u0)}×${Math.round(v1 - v0)} px · vis ${(det.visibleFraction * 100).toFixed(0)}%`, u0, v1 + 14 * px)
    }
    const tr = f.track
    if (tr.footPixel) {
      const fp = tr.footPixel
      ctx.strokeStyle = C.cyan
      ctx.lineWidth = 1.5 * px
      ctx.beginPath()
      ctx.moveTo(fp.u - 7 * px, fp.v)
      ctx.lineTo(fp.u + 7 * px, fp.v)
      ctx.moveTo(fp.u, fp.v - 7 * px)
      ctx.lineTo(fp.u, fp.v + 7 * px)
      ctx.stroke()
    }
    if (tr.position && d.Hinv) {
      // filtered floor position, drawn back through the calibrated homography
      ctx.strokeStyle = tr.status === 'coasting' ? C.amber : C.teal
      ctx.lineWidth = 1.5 * px
      ctx.beginPath()
      for (let k = 0; k <= 40; k++) {
        const a = (k / 40) * Math.PI * 2
        const q = floorToPixel(d.Hinv, { x: tr.position.x + Math.cos(a) * 0.24, y: tr.position.y + Math.sin(a) * 0.24 })
        if (!q) continue
        if (k) ctx.lineTo(q.u, q.v)
        else ctx.moveTo(q.u, q.v)
      }
      ctx.stroke()
      const c = floorToPixel(d.Hinv, tr.position)
      if (c) {
        ctx.fillStyle = tr.status === 'coasting' ? C.amber : C.teal
        ctx.font = `${11 * px}px "IBM Plex Mono", ui-monospace, monospace`
        ctx.fillText(`(${tr.position.x.toFixed(3)}, ${tr.position.y.toFixed(3)}) m`, c.u + 14 * px, c.v + 16 * px)
      }
    }

    // HUD
    const h = f.health.camera
    ctx.font = `${11 * px}px "IBM Plex Mono", ui-monospace, monospace`
    ctx.fillStyle = '#000000aa'
    ctx.fillRect(0, 0, IW, 22 * px)
    ctx.fillStyle = h.state === 'online' ? C.dim : h.state === 'degraded' ? C.amber : C.rose
    ctx.fillText(
      `${cfg.camera.id}  ${IW}×${IH}  ${h.fps.toFixed(0)} fps  inf ${h.inferenceMs.toFixed(1)} ms  e2e ${h.pipelineMs.toFixed(1)} ms  drop ${h.droppedFrames}  exp ${h.exposureMs.toFixed(1)} ms`,
      8 * px,
      15 * px,
    )
    ctx.textAlign = 'right'
    ctx.fillStyle = o.live ? C.cyan : C.violet
    ctx.fillText(o.live ? 'LIVE STREAM · MEAS' : 'SYNTHETIC RENDER · SIM', IW - 8 * px, 15 * px)
    ctx.textAlign = 'left'
    if (h.state === 'offline') {
      ctx.fillStyle = '#000000cc'
      ctx.fillRect(0, 0, IW, IH)
      ctx.fillStyle = C.rose
      ctx.font = `600 ${22 * px}px "IBM Plex Mono", ui-monospace, monospace`
      ctx.textAlign = 'center'
      ctx.fillText('NO SIGNAL', IW / 2, IH / 2)
      ctx.font = `${12 * px}px "IBM Plex Mono", ui-monospace, monospace`
      ctx.fillStyle = C.dim
      ctx.fillText(`tracker ${f.track.status}${f.track.position ? ' · coasting on prediction' : ''}`, IW / 2, IH / 2 + 22 * px)
      ctx.textAlign = 'left'
    }
  }
}

function convexHull(pts: Pixel[]): Pixel[] {
  const p = [...pts].sort((a, b) => a.u - b.u || a.v - b.v)
  if (p.length < 3) return p
  const cross = (o: Pixel, a: Pixel, b: Pixel) => (a.u - o.u) * (b.v - o.v) - (a.v - o.v) * (b.u - o.u)
  const lower: Pixel[] = []
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop()
    lower.push(q)
  }
  const upper: Pixel[] = []
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop()
    upper.push(q)
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}
