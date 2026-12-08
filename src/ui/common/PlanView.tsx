import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Vec2 } from '../../contracts/geometry'
import { buildCameraModel, pixelRay } from '../../spatial/camera'
import { applianceBox, cabinetBox, constrainToWalkable, projectableSurfaces } from '../../spatial/surfaces'
import { computeZoneMap } from '../../spatial/zones'
import { useQuantisedHeading, useQuantisedHeadingConfidence } from './useHeading'
import { useTaskSurfaceIds } from './useTask'
import { rayPlane, v2, v3 } from '../../spatial/vec'
import { history } from '../../state/history'
import { app, useApp } from '../../state/store'
import { C, surfaceColor } from './theme'

/**
 * Top-down plan in kitchen metres. SVG user units are metres with the back
 * wall at the top, so (x, y) in the kitchen frame are SVG (x, y) directly.
 */
export function PlanView({
  interactive = false,
  zones = false,
  trail = true,
  fov = true,
  proximity = true,
  children,
  className = '',
  pad = 0.3,
}: {
  interactive?: boolean
  zones?: boolean
  trail?: boolean
  fov?: boolean
  proximity?: boolean
  children?: ReactNode
  className?: string
  pad?: number
}) {
  const cfg = useApp((s) => s.config)
  const frame = useApp((s) => s.frame)
  const sim = useApp((s) => s.providerKind === 'simulation')
  const svgRef = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState(false)
  const [hover, setHover] = useState<Vec2 | null>(null)
  const { width: W, depth: D } = cfg.room
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  const cam = useMemo(() => buildCameraModel(cfg.camera), [cfg.camera])
  const fovPoly = useMemo(() => {
    const { width, height } = cfg.camera.resolution
    // floor intersection of the image border, sampled
    const pts: Vec2[] = []
    const border: { u: number; v: number }[] = []
    for (let k = 0; k <= 16; k++) border.push({ u: (width * k) / 16, v: height })
    for (let k = 16; k >= 0; k--) border.push({ u: (width * k) / 16, v: 0 })
    for (const px of border) {
      const hit = rayPlane(cam.position, pixelRay(cam, px), v3(0, 0, 0), v3(0, 0, 1))
      if (hit && Math.hypot(hit.x - cam.position.x, hit.y - cam.position.y) < 12) pts.push(v2(hit.x, hit.y))
    }
    return pts
  }, [cam, cfg.camera.resolution])

  const activeId = frame?.selection.activeId ?? null
  const zoneImg = useZoneImage(zones, activeId)
  const trailPts = useTrail(trail)

  const toPlan = (e: React.PointerEvent): Vec2 | null => {
    const svg = svgRef.current
    const m = svg?.getScreenCTM()
    if (!svg || !m) return null
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    return v2(p.x, p.y)
  }

  const est = frame?.track.position
  const truth = frame?.truth
  return (
    <svg
      ref={svgRef}
      viewBox={`${-pad} ${-pad} ${W + pad * 2} ${D + pad * 2}`}
      className={`block select-none ${className}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerMove={(e) => {
        const p = toPlan(e)
        setHover(p)
        if (drag && p && sim) app.get().send({ type: 'sim.teleport', position: constrainToWalkable(p, app.get().config) })
      }}
      onPointerLeave={() => setHover(null)}
      onPointerUp={() => setDrag(false)}
      onClick={(e) => {
        if (!interactive || !sim || drag) return
        const p = toPlan(e as unknown as React.PointerEvent)
        if (p && p.x > 0 && p.y > 0 && p.x < W && p.y < D) app.get().send({ type: 'sim.setTarget', target: constrainToWalkable(p, app.get().config) })
      }}
      style={{ cursor: interactive && sim ? 'crosshair' : 'default' }}
    >
      <defs>
        <pattern id="pv-grid" width="0.5" height="0.5" patternUnits="userSpaceOnUse">
          <path d="M 0.5 0 L 0 0 0 0.5" fill="none" stroke={C.line} strokeWidth="0.008" />
        </pattern>
        <marker id="hp-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill={C.teal} />
        </marker>
      </defs>
      <rect x={0} y={0} width={W} height={D} fill={C.bg} />
      <rect x={0} y={0} width={W} height={D} fill="url(#pv-grid)" />
      {zoneImg && <image href={zoneImg} x={0} y={0} width={W} height={D} preserveAspectRatio="none" style={{ imageRendering: 'pixelated' }} />}
      {fov && <polygon points={fovPoly.map((p) => `${p.x},${p.y}`).join(' ')} fill={`${C.cyan}0c`} stroke={`${C.cyan}55`} strokeWidth="0.01" strokeDasharray="0.04 0.03" />}
      <rect x={0} y={0} width={W} height={D} fill="none" stroke={C.lineStrong} strokeWidth="0.02" />

      {cfg.appliances.map((a) => {
        const b = applianceBox(a, cfg)
        return (
          <g key={a.id}>
            <rect x={b.min.x} y={b.min.y} width={b.max.x - b.min.x} height={b.max.y - b.min.y} fill="#11171d" stroke="#2a3540" strokeWidth="0.008" />
            <text x={(b.min.x + b.max.x) / 2} y={(b.min.y + b.max.y) / 2} fontSize="0.08" fill={C.mute} textAnchor="middle" dominantBaseline="middle" fontFamily="IBM Plex Mono,ui-monospace,monospace">
              {a.label}
            </text>
          </g>
        )
      })}
      {cfg.cabinets.map((c) => {
        const b = cabinetBox(c, cfg)
        const upper = c.kind === 'upper'
        return (
          <rect
            key={c.id}
            x={b.min.x}
            y={b.min.y}
            width={b.max.x - b.min.x}
            height={b.max.y - b.min.y}
            fill={upper ? 'none' : '#0f1419'}
            stroke={upper ? '#3a4652' : '#25303a'}
            strokeWidth="0.008"
            strokeDasharray={upper ? '0.03 0.02' : undefined}
          />
        )
      })}
      {faces.map((f) => {
        const idx = cfg.cabinets.findIndex((c) => c.id === f.id)
        const isActive = f.id === activeId
        const isHl = f.id === frame?.selection.highlightId
        const mid = v2((f.floorA.x + f.floorB.x) / 2, (f.floorA.y + f.floorB.y) / 2)
        return (
          <g key={f.id}>
            <line x1={f.floorA.x} y1={f.floorA.y} x2={f.floorB.x} y2={f.floorB.y} stroke={isHl ? C.teal : isActive ? C.cyan : surfaceColor(idx)} strokeOpacity={isActive || isHl ? 1 : 0.55} strokeWidth={isActive ? 0.05 : 0.025} />
            <text x={mid.x + f.normal.x * 0.12} y={mid.y + f.normal.y * 0.12} fontSize="0.1" fill={isActive ? C.cyan : C.dim} textAnchor="middle" dominantBaseline="middle" fontFamily="IBM Plex Mono,ui-monospace,monospace">
              {f.label}
            </text>
          </g>
        )
      })}

      {/* devices */}
      <g>
        <path d={`M ${cfg.camera.position.x} ${cfg.camera.position.y} l -0.07 0.07 l 0.14 0 z`} fill={C.cyan} transform={`rotate(${(Math.atan2(cfg.camera.target.y - cfg.camera.position.y, cfg.camera.target.x - cfg.camera.position.x) * 180) / Math.PI + 90} ${cfg.camera.position.x} ${cfg.camera.position.y})`} />
        <circle cx={cfg.projector.position.x} cy={cfg.projector.position.y} r={0.06} fill="none" stroke={C.teal} strokeWidth="0.015" />
        <circle cx={cfg.projector.position.x} cy={cfg.projector.position.y} r={0.015} fill={C.teal} />
        {frame?.projector.footprint && (
          <line
            x1={cfg.projector.position.x}
            y1={cfg.projector.position.y}
            x2={(frame.projector.footprint[0].x + frame.projector.footprint[2].x) / 2}
            y2={(frame.projector.footprint[0].y + frame.projector.footprint[2].y) / 2}
            stroke={C.teal}
            strokeWidth="0.012"
            strokeOpacity={frame.projector.shutterOpen ? 0.8 : 0.3}
          />
        )}
      </g>

      {trail && trailPts.length > 1 && <polyline points={trailPts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={C.teal} strokeOpacity="0.5" strokeWidth="0.015" />}

      {proximity && est && frame &&
        frame.proximity
          .filter((e) => e.eligible)
          .map((e) => (
            <line key={e.surfaceId} x1={est.x} y1={est.y} x2={e.closest.x} y2={e.closest.y} stroke={e.surfaceId === activeId ? C.cyan : C.mute} strokeWidth="0.01" strokeDasharray={e.surfaceId === activeId ? undefined : '0.03 0.03'} />
          ))}

      {truth && (
        <g>
          {truth.target && (
            <>
              <line x1={truth.position.x} y1={truth.position.y} x2={truth.target.x} y2={truth.target.y} stroke={C.violet} strokeWidth="0.01" strokeDasharray="0.04 0.03" />
              <circle cx={truth.target.x} cy={truth.target.y} r={0.06} fill="none" stroke={C.violet} strokeWidth="0.012" />
            </>
          )}
          <circle
            cx={truth.position.x}
            cy={truth.position.y}
            r={0.19}
            fill={`${C.violet}33`}
            stroke={C.violet}
            strokeWidth="0.012"
            style={{ cursor: interactive ? 'grab' : 'default' }}
            onPointerDown={(e) => {
              if (!interactive) return
              e.stopPropagation()
              ;(e.target as Element).setPointerCapture(e.pointerId)
              setDrag(true)
            }}
            onPointerUp={() => setTimeout(() => setDrag(false), 0)}
          />
          <line x1={truth.position.x} y1={truth.position.y} x2={truth.position.x + Math.cos(truth.heading) * 0.24} y2={truth.position.y + Math.sin(truth.heading) * 0.24} stroke={C.violet} strokeWidth="0.015" />
        </g>
      )}
      {est && (
        <g>
          <circle cx={est.x} cy={est.y} r={0.24} fill="none" stroke={frame?.track.status === 'coasting' ? C.amber : C.teal} strokeWidth="0.014" />
          <circle cx={est.x} cy={est.y} r={0.025} fill={C.teal} />
          {frame?.track.heading !== null && frame?.track.heading !== undefined && (
            <>
              <path d={gazeWedge(est.x, est.y, frame.track.heading, ((cfg.selection.maxGazeAngleDeg ?? 110) * Math.PI) / 180, 0.9)} fill={`${C.teal}14`} stroke={`${C.teal}55`} strokeWidth="0.008" strokeDasharray="0.03 0.03" />
              <line x1={est.x} y1={est.y} x2={est.x + Math.cos(frame.track.heading) * 0.42} y2={est.y + Math.sin(frame.track.heading) * 0.42} stroke={C.teal} strokeWidth="0.022" markerEnd="url(#hp-arrow)" />
            </>
          )}
        </g>
      )}
      {children}
      {hover && hover.x >= 0 && hover.y >= 0 && hover.x <= W && hover.y <= D && (
        <text x={W} y={D + pad * 0.7} fontSize="0.09" fill={C.dim} textAnchor="end" fontFamily="IBM Plex Mono,ui-monospace,monospace">
          ({hover.x.toFixed(3)}, {hover.y.toFixed(3)}) m
        </text>
      )}
      <text x={0} y={-pad * 0.35} fontSize="0.08" fill={C.mute} fontFamily="IBM Plex Mono,ui-monospace,monospace">
        back wall · y=0
      </text>
    </svg>
  )
}

function useZoneImage(enabled: boolean, activeId: string | null): string | null {
  const cfg = useApp((s) => s.config)
  const heading = useQuantisedHeading()
  const hConf = useQuantisedHeadingConfidence()
  const task = useTaskSurfaceIds()
  return useMemo(() => {
    if (!enabled) return null
    const faces = projectableSurfaces(cfg)
    const map = computeZoneMap(cfg, faces, activeId, 0.05, heading, hConf, { taskSurfaceIds: task })
    const canvas = document.createElement('canvas')
    canvas.width = map.cols
    canvas.height = map.rows
    const ctx = canvas.getContext('2d')!
    const img = ctx.createImageData(map.cols, map.rows)
    const idxOf = (id: string) => cfg.cabinets.findIndex((c) => c.id === id)
    const rgb = map.surfaceIds.map((id) => {
      const n = parseInt(surfaceColor(idxOf(id)).slice(1), 16)
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    })
    const activeIdx = map.surfaceIds.indexOf(activeId ?? '')
    for (let i = 0; i < map.owner.length; i++) {
      const o = map.owner[i]
      if (o === 255) continue
      const c = i % map.cols
      const r = Math.floor(i / map.cols)
      if (map.band[i]) {
        img.data.set([245, 185, 66, (c + r) % 4 < 2 ? 110 : 40], i * 4)
      } else {
        const a = map.retain[i] && o === activeIdx ? 80 : 38
        img.data.set([...rgb[o], a], i * 4)
      }
    }
    ctx.putImageData(img, 0, 0)
    return canvas.toDataURL()
  }, [enabled, cfg, activeId, heading, hConf, task])
}

function useTrail(enabled: boolean): Vec2[] {
  const [pts, setPts] = useState<Vec2[]>([])
  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => {
      const out: Vec2[] = []
      let k = 0
      history.forEach(12000, (i) => {
        const x = history.cols.estX[i]
        if (Number.isFinite(x) && k++ % 3 === 0) out.push(v2(x, history.cols.estY[i]))
      })
      setPts(out)
    }, 150)
    return () => clearInterval(id)
  }, [enabled])
  return pts
}

/** SVG path for the eligible-facing wedge (± half-angle around heading). */
function gazeWedge(x: number, y: number, h: number, half: number, r: number): string {
  const a0 = h - half
  const a1 = h + half
  const large = half * 2 > Math.PI ? 1 : 0
  return `M${x},${y} L${x + Math.cos(a0) * r},${y + Math.sin(a0) * r} A${r},${r} 0 ${large} 1 ${x + Math.cos(a1) * r},${y + Math.sin(a1) * r} Z`
}
