import { useEffect, useMemo, useRef, useState } from 'react'
import type { Mat3, Vec2 } from '../../contracts/geometry'
import type { SurfaceWarp } from '../../contracts/kitchen'
import type { TestPattern } from '../../contracts/telemetry'
import { applyHomography, invert3 } from '../../spatial/homography'
import { doorOf, surfaceFace } from '../../spatial/surfaces'
import { dot3, sub3, v2 } from '../../spatial/vec'
import { app, useApp } from '../../state/store'
import { buildContentSpec, contentKey } from './content'
import { drawProjectionContent } from './projectionContent'
import { C } from './theme'

/** Affine-maps triangle (s0,s1,s2) of `img` onto (d0,d1,d2). */
function drawTriangle(ctx: CanvasRenderingContext2D, img: CanvasImageSource, s: Vec2[], d: Vec2[]) {
  const [d0, d1, d2] = d
  // M · S = D  →  M = D · S⁻¹, with S the source points as homogeneous columns
  const Si = invert3([s[0].x, s[1].x, s[2].x, s[0].y, s[1].y, s[2].y, 1, 1, 1])
  if (!Si) return
  const m = (r0: number, r1: number, r2: number, col: number) => r0 * Si[col] + r1 * Si[3 + col] + r2 * Si[6 + col]
  const a = m(d0.x, d1.x, d2.x, 0)
  const c = m(d0.x, d1.x, d2.x, 1)
  const e = m(d0.x, d1.x, d2.x, 2)
  const b = m(d0.y, d1.y, d2.y, 0)
  const dd = m(d0.y, d1.y, d2.y, 1)
  const f = m(d0.y, d1.y, d2.y, 2)
  ctx.save()
  // expand the clip by a hair so adjacent triangles don't leave seams
  const cx = (d0.x + d1.x + d2.x) / 3
  const cy = (d0.y + d1.y + d2.y) / 3
  ctx.beginPath()
  for (const [i, p] of [d0, d1, d2].entries()) {
    const x = p.x + (p.x - cx) * 0.02
    const y = p.y + (p.y - cy) * 0.02
    if (i) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
  }
  ctx.closePath()
  ctx.clip()
  ctx.transform(a, b, c, dd, e, f)
  ctx.drawImage(img, 0, 0)
  ctx.restore()
}

/** Draws `img` through a unit-square → destination homography by piecewise-affine subdivision. */
export function drawHomographyWarp(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, H: Mat3, N = 14) {
  const iw = img.width
  const ih = img.height
  const P = (u: number, v: number) => {
    const p = applyHomography(H, { x: u, y: v })
    return p ? v2(p.x, p.y) : v2(0, 0)
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const u0 = i / N
      const u1 = (i + 1) / N
      const w0 = j / N
      const w1 = (j + 1) / N
      const s = [v2(u0 * iw, w0 * ih), v2(u1 * iw, w0 * ih), v2(u1 * iw, w1 * ih), v2(u0 * iw, w1 * ih)]
      const d = [P(u0, w0), P(u1, w0), P(u1, w1), P(u0, w1)]
      drawTriangle(ctx, img, [s[0], s[1], s[2]], [d[0], d[1], d[2]])
      drawTriangle(ctx, img, [s[0], s[2], s[3]], [d[0], d[2], d[3]])
    }
  }
}

/** Renders the current content into an offscreen canvas, re-rendering only when it changes. */
export function useContentCanvas(surfaceId: string | null, width = 640, recipePreview = false, pattern?: TestPattern) {
  const key = useApp((s) => contentKey(buildContentSpec(s, surfaceId, recipePreview, pattern)))
  const canvas = useMemo(() => document.createElement('canvas'), [])
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const spec = buildContentSpec(app.get(), surfaceId, recipePreview, pattern)
    if (!spec) return
    canvas.width = width
    canvas.height = Math.round((width * spec.heightM) / spec.widthM)
    const ctx = canvas.getContext('2d')
    if (ctx) drawProjectionContent(ctx, canvas.width, canvas.height, spec)
    setVersion((v) => v + 1)
  }, [key, surfaceId, canvas, width, recipePreview, pattern])
  return { canvas, version, ready: key !== 'none' }
}

/** Rectified content as the operator reads it on the door. */
export function ContentPreview({ surfaceId, className = '', recipePreview = false }: { surfaceId: string | null; className?: string; recipePreview?: boolean }) {
  const { canvas, version, ready } = useContentCanvas(surfaceId, 640, recipePreview)
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const out = ref.current
    if (!out || !ready) return
    out.width = canvas.width
    out.height = canvas.height
    out.getContext('2d')?.drawImage(canvas, 0, 0)
  }, [canvas, version, ready])
  if (!ready) return <div className={`flex items-center justify-center bg-black font-mono text-[11px] text-fg-mute ${className}`}>no active surface</div>
  return <canvas ref={ref} role="img" aria-label={recipePreview ? 'Recipe style preview' : 'Rendered projection content'} className={`block w-full bg-black ${className}`} />
}

/**
 * The projector's own raster: what is actually emitted. The door content is
 * pre-warped (keystone-corrected) into the quad that lands on the door; the
 * rest of the raster is black (no light).
 */
export function RasterView() {
  const proj = useApp((s) => s.frame?.projector ?? null)
  const spec = useApp((s) => s.config.projector)
  const { canvas, version, ready } = useContentCanvas(proj?.surfaceId ?? null)
  const ref = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })

  useEffect(() => {
    const ro = new ResizeObserver(() => {
      const r = wrap.current!.getBoundingClientRect()
      setSize({ w: r.width, h: r.height })
    })
    ro.observe(wrap.current!)
    return () => ro.disconnect()
  }, [])

  const H = proj?.prewarp
  const pix = proj?.prewarpPixels
  const shutter = proj?.shutterOpen ?? false
  const pattern = proj?.testPattern
  useEffect(() => {
    const out = ref.current
    if (!out || !size.w) return
    const dpr = window.devicePixelRatio || 1
    out.width = size.w * dpr
    out.height = size.h * dpr
    const ctx = out.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.w, size.h)
    const RW = spec.resolution.width
    const RH = spec.resolution.height
    const sc = Math.min((size.w - 16) / RW, (size.h - 30) / RH)
    const ox = (size.w - RW * sc) / 2
    const oy = 18
    ctx.save()
    ctx.translate(ox, oy)
    ctx.scale(sc, sc)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, RW, RH)
    ctx.strokeStyle = C.line
    ctx.lineWidth = 1 / sc
    for (let k = 1; k < 10; k++) {
      ctx.beginPath()
      ctx.moveTo((RW * k) / 10, 0)
      ctx.lineTo((RW * k) / 10, RH)
      ctx.moveTo(0, (RH * k) / 10)
      ctx.lineTo(RW, (RH * k) / 10)
      ctx.stroke()
    }
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, RW, RH)
    ctx.clip()
    if (H && ready) {
      ctx.globalAlpha = shutter ? 1 : 0.18
      drawHomographyWarp(ctx, canvas, H)
      ctx.globalAlpha = 1
    }
    ctx.restore()
    if (pix) {
      ctx.strokeStyle = proj?.contentFits ? C.teal : C.rose
      ctx.lineWidth = 1.5 / sc
      ctx.beginPath()
      pix.forEach((p, i) => (i ? ctx.lineTo(p.u, p.v) : ctx.moveTo(p.u, p.v)))
      ctx.closePath()
      ctx.stroke()
      ctx.fillStyle = C.dim
      ctx.font = `${10 / sc}px "IBM Plex Mono", ui-monospace, monospace`
      const names = ['TL', 'TR', 'BR', 'BL']
      pix.forEach((p, i) => {
        ctx.fillText(`${names[i]} ${p.u.toFixed(0)},${p.v.toFixed(0)}`, Math.min(RW - 110 / sc, Math.max(4 / sc, p.u + 4 / sc)), Math.min(RH - 4 / sc, Math.max(12 / sc, p.v + (i < 2 ? -6 : 14) / sc)))
      })
    }
    ctx.strokeStyle = C.lineStrong
    ctx.lineWidth = 1 / sc
    ctx.strokeRect(0, 0, RW, RH)
    ctx.restore()
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace'
    ctx.fillStyle = C.mute
    ctx.fillText(`PROJECTOR RASTER ${RW}×${RH} · pre-warped${pattern && pattern !== 'none' ? ` · pattern ${pattern}` : ''}`, ox, 12)
    ctx.textAlign = 'right'
    ctx.fillStyle = shutter ? C.teal : C.amber
    ctx.fillText(shutter ? 'SHUTTER OPEN' : proj?.slewing ? 'SLEWING · SHUTTER CLOSED' : 'SHUTTER CLOSED', ox + RW * sc, 12)
    ctx.textAlign = 'left'
  }, [size, H, pix, version, ready, canvas, shutter, spec, proj?.contentFits, proj?.slewing, pattern])

  return (
    <div ref={wrap} className="relative h-full w-full">
      <canvas ref={ref} className="absolute inset-0 h-full w-full" />
    </div>
  )
}

/**
 * Door plane in metres: the cabinet face, the usable content rectangle
 * (with calibration warp), and the projector's full keystoned footprint on
 * that plane. Warp corners are draggable when `editable`.
 */
export function DoorView({ surfaceId, editable = false }: { surfaceId: string | null; editable?: boolean }) {
  const cfg = useApp((s) => s.config)
  const footprint = useApp((s) => (s.frame?.projector.surfaceId === surfaceId ? s.frame?.projector.footprint ?? null : null))
  const svgRef = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const cab = cfg.cabinets.find((c) => c.id === surfaceId)
  if (!cab) return <div className="flex h-full items-center justify-center font-mono text-[11px] text-fg-mute">select a projectable surface</div>
  const face = surfaceFace(cab, cfg)
  const toDoor = (p: { x: number; y: number; z: number }) => {
    const d = sub3(p, face.center)
    return v2(dot3(d, face.uAxis), dot3(d, face.vAxis))
  }
  const content = face.content.map(toDoor)
  const fp = footprint?.map(toDoor) ?? null
  const hw = face.width / 2
  const hh = face.height / 2
  const ext = Math.max(hw, hh) * 2.1
  const pts = (q: Vec2[]) => q.map((p) => `${p.x},${-p.y}`).join(' ')
  const warp: SurfaceWarp = cfg.surfaceWarps.find((w) => w.surfaceId === cab.id) ?? { surfaceId: cab.id, corners: [v2(0, 0), v2(0, 0), v2(0, 0), v2(0, 0)] }
  const { x: ou, y: ov } = face.contentOffset
  const nominal = [v2(ou - face.contentWidth / 2, ov + face.contentHeight / 2), v2(ou + face.contentWidth / 2, ov + face.contentHeight / 2), v2(ou + face.contentWidth / 2, ov - face.contentHeight / 2), v2(ou - face.contentWidth / 2, ov - face.contentHeight / 2)]
  const door = doorOf(cab)
  // door bottom/top in face-local v (the face may be an eye-level band of a taller door)
  const vb = cab.elevation - face.center.z
  const vt = cab.elevation + cab.height - face.center.z
  const clipY = (y: number) => Math.max(-hh, Math.min(hh, y))

  const toLocal = (e: React.PointerEvent) => {
    const m = svgRef.current?.getScreenCTM()
    if (!m) return null
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    return v2(p.x, -p.y)
  }
  const setWarp = (k: number, p: Vec2, commit: boolean) => {
    const corners = warp.corners.map((c, i) => (i === k ? v2(+(p.x - nominal[k].x).toFixed(4), +(p.y - nominal[k].y).toFixed(4)) : c)) as SurfaceWarp['corners']
    const next = { ...cfg, surfaceWarps: [...cfg.surfaceWarps.filter((w) => w.surfaceId !== cab.id), { surfaceId: cab.id, corners }] }
    if (commit) app.setConfig(next)
    else app.set({ config: next })
  }

  return (
    <svg
      ref={svgRef}
      viewBox={`${-ext} ${-ext * 0.82} ${ext * 2} ${ext * 1.64}`}
      className="h-full w-full select-none"
      onPointerMove={(e) => {
        if (drag === null) return
        const p = toLocal(e)
        if (p) setWarp(drag, p, false)
      }}
      onPointerUp={(e) => {
        if (drag === null) return
        const p = toLocal(e)
        if (p) setWarp(drag, p, true)
        setDrag(null)
      }}
    >
      <defs>
        <pattern id="door-hatch" width="0.03" height="0.03" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="0.03" stroke="#ffffff10" strokeWidth="0.006" />
        </pattern>
      </defs>
      {fp && <polygon points={pts(fp)} fill={`${C.teal}10`} stroke={C.teal} strokeWidth="0.006" strokeDasharray="0.02 0.015" />}
      <rect x={-hw} y={-hh} width={face.width} height={face.height} fill={door.color} fillOpacity={0.14} stroke="#4a5866" strokeWidth="0.006" />
      <rect x={-hw} y={-hh} width={face.width} height={face.height} fill="url(#door-hatch)" />
      {door.count === 2 && <line x1={0} y1={-hh} x2={0} y2={hh} stroke="#7d8fa3" strokeWidth={Math.max(0.004, door.gapM)} />}
      {door.style === 'shaker' &&
        (door.count === 2 ? [-hw / 2, hw / 2] : [0]).map((cx) => {
          const w = face.width / door.count - 2 * door.railM
          const y0 = clipY(-(vt - door.railM))
          const y1 = clipY(-(vb + door.railM))
          return w > 0 && y1 > y0 ? <rect key={cx} x={cx - w / 2} y={y0} width={w} height={y1 - y0} fill="none" stroke="#7d8fa3" strokeWidth="0.004" strokeDasharray="0.012 0.008" /> : null
        })}
      {door.handle !== 'none' &&
        (door.count === 2 ? [-1, 1] : [1]).map((side) => {
          // pulls: 12 cm bars, 4 cm in from the edge they are on
          const inset = 0.04
          if (door.handle === 'left' || door.handle === 'right') {
            const x = door.handle === 'left' ? -hw + inset : hw - inset
            return side === 1 || door.count === 1 ? <rect key={side} x={x - 0.006} y={-0.06} width={0.012} height={0.12} fill={C.dim} rx={0.004} /> : null
          }
          const yEdge = door.handle === 'bottom' ? -(vb + inset) : -(vt - inset)
          if (yEdge < -hh - 0.001 || yEdge > hh + 0.001) return null
          const x = door.count === 2 ? side * 0.1 : 0
          return <rect key={side} x={x - 0.06} y={yEdge - 0.006} width={0.12} height={0.012} fill={C.dim} rx={0.004} />
        })}
      <polygon points={pts(content)} fill={`${C.cyan}12`} stroke={C.cyan} strokeWidth="0.007" />
      <line x1={-hw} y1={hh + 0.05} x2={hw} y2={hh + 0.05} stroke={C.mute} strokeWidth="0.004" />
      <text x={0} y={hh + 0.09} fontSize="0.04" textAnchor="middle" fill={C.dim} fontFamily="IBM Plex Mono,ui-monospace,monospace">
        door {(face.width * 1000).toFixed(0)} × {(face.height * 1000).toFixed(0)} mm
      </text>
      <text x={0} y={-hh - 0.04} fontSize="0.04" textAnchor="middle" fill={C.cyan} fontFamily="IBM Plex Mono,ui-monospace,monospace">
        content {(face.contentWidth * 1000).toFixed(0)} × {(face.contentHeight * 1000).toFixed(0)} mm · margin {(cfg.surfaceMargin * 100).toFixed(0)}%{door.style === 'shaker' ? ' · frame' : ''}{door.handle !== 'none' ? ' · handle' : ''}
      </text>
      {fp && (
        <text x={fp[0].x} y={-fp[0].y - 0.02} fontSize="0.035" fill={C.teal} fontFamily="IBM Plex Mono,ui-monospace,monospace">
          raster footprint
        </text>
      )}
      {editable &&
        content.map((p, k) => (
          <g key={k}>
            <circle
              cx={p.x}
              cy={-p.y}
              r={0.025}
              fill={drag === k ? C.amber : '#000'}
              stroke={C.amber}
              strokeWidth="0.006"
              style={{ cursor: 'move' }}
              onPointerDown={(e) => {
                e.stopPropagation()
                ;(e.target as Element).setPointerCapture(e.pointerId)
                setDrag(k)
              }}
            />
            <text x={p.x + 0.035} y={-p.y + (k < 2 ? -0.03 : 0.05)} fontSize="0.03" fill={C.amber} fontFamily="IBM Plex Mono,ui-monospace,monospace">
              {['TL', 'TR', 'BR', 'BL'][k]} Δ{(warp.corners[k].x * 1000).toFixed(0)},{(warp.corners[k].y * 1000).toFixed(0)} mm
            </text>
          </g>
        ))}
      <line x1={-0.02} y1={0} x2={0.02} y2={0} stroke={C.mute} strokeWidth="0.003" />
      <line x1={0} y1={-0.02} x2={0} y2={0.02} stroke={C.mute} strokeWidth="0.003" />
    </svg>
  )
}
