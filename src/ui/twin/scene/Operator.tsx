import { hasStage } from '../../panels/Stage'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import { useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { Vec2 } from '../../../contracts/geometry'
import { projectableSurfaces } from '../../../spatial/surfaces'
import { constrainToWalkable } from '../../../spatial/surfaces'
import { v2, v3 } from '../../../spatial/vec'
import { history } from '../../../state/history'
import { app, useApp } from '../../../state/store'
import { C } from '../../common/theme'
import { Label, Polyline } from './util'

const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)

/** Intersects the pointer ray with the floor; returns kitchen-frame XY. */
function floorPoint(e: { ray: THREE.Ray }): Vec2 | null {
  const p = new THREE.Vector3()
  return e.ray.intersectPlane(floorPlane, p) ? v2(p.x, p.z) : null
}

/** Floor interaction: hover readout and click-to-walk. */
export function FloorInteraction({ onHover }: { onHover: (p: Vec2 | null) => void }) {
  const cfg = useApp((s) => s.config)
  const sim = useApp((s) => s.providerKind === 'simulation')
  const down = useRef<{ x: number; y: number } | null>(null)
  return (
    <mesh
      rotation-x={-Math.PI / 2}
      position={[cfg.room.width / 2, 0.0005, cfg.room.depth / 2]}
      onPointerMove={(e) => onHover(floorPoint(e))}
      onPointerOut={() => onHover(null)}
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
      onPointerUp={(e) => {
        const d = down.current
        down.current = null
        if (!sim || app.get().layoutEdit || e.button !== 0 || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return
        const p = floorPoint(e)
        if (p) app.get().send({ type: 'sim.setTarget', target: constrainToWalkable(p, app.get().config) })
      }}
    >
      <planeGeometry args={[cfg.room.width, cfg.room.depth]} />
      <meshBasicMaterial visible={false} />
    </mesh>
  )
}

/** Simulated body (SIM ground truth). Draggable. */
export function SimBody() {
  const truth = useApp((s) => s.frame?.truth ?? null)
  const layers = useApp((s) => s.layers)
  const est = useApp((s) => s.frame?.track.position ?? null)
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null
  const [dragging, setDragging] = useState(false)
  if (!truth) return null
  const p = truth.position

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    ;(e.target as Element | null)?.setPointerCapture?.(e.pointerId)
    setDragging(true)
    if (controls) controls.enabled = false
  }
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    if (!dragging) return
    e.stopPropagation()
    const fp = floorPoint(e)
    if (fp) app.get().send({ type: 'sim.teleport', position: constrainToWalkable(fp, app.get().config) })
  }
  const onUp = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    setDragging(false)
    if (controls) controls.enabled = true
  }

  return (
    <group>
      <group position={[p.x, 0, p.y]} rotation-y={-truth.heading + Math.PI / 2}>
        <mesh position={[0, 0.78, 0]} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
          onPointerOver={() => (document.body.style.cursor = 'grab')} onPointerOut={() => (document.body.style.cursor = '')}>
          <capsuleGeometry args={[0.19, 1.16, 6, 16]} />
          <meshStandardMaterial color={C.violet} transparent opacity={dragging ? 0.4 : 0.22} depthWrite={false} />
        </mesh>
        <mesh position={[0, 1.6, 0]}>
          <sphereGeometry args={[0.1, 16, 12]} />
          <meshStandardMaterial color={C.violet} transparent opacity={0.35} />
        </mesh>
        {/* heading */}
        <mesh position={[0, 1.25, 0.24]} rotation-x={Math.PI / 2}>
          <coneGeometry args={[0.04, 0.1, 10]} />
          <meshBasicMaterial color={C.violet} />
        </mesh>
      </group>
      {truth.target && (
        <group>
          <mesh rotation-x={-Math.PI / 2} position={[truth.target.x, 0.004, truth.target.y]}>
            <ringGeometry args={[0.07, 0.085, 32]} />
            <meshBasicMaterial color={C.violet} transparent opacity={0.8} />
          </mesh>
          <Polyline points={[v3(p.x, p.y, 0.004), v3(truth.target.x, truth.target.y, 0.004)]} color={C.violet} opacity={0.5} dashed />
        </group>
      )}
      {layers.truth && est && (
        <group>
          <Polyline points={[v3(p.x, p.y, 0.01), v3(est.x, est.y, 0.01)]} color={C.amber} />
        </group>
      )}
    </group>
  )
}

/** Tracker output (EST): what the system believes. Identical in live mode. */
export function TrackMarker() {
  const track = useApp((s) => s.frame?.track ?? null)
  const layers = useApp((s) => s.layers)
  const split = useApp((s) => hasStage(s.module) || s.layoutEdit)
  if (!track?.position) return null
  const p = track.position
  const color = track.status === 'confirmed' ? C.teal : track.status === 'coasting' ? C.amber : C.cyan
  return (
    <group>
      <group position={[p.x, 0, p.y]}>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.006, 0]}>
          <ringGeometry args={[0.24, 0.255, 48]} />
          <meshBasicMaterial color={color} />
        </mesh>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.006, 0]}>
          <circleGeometry args={[0.03, 20]} />
          <meshBasicMaterial color={color} />
        </mesh>
        {/* crosshair */}
        {[0, Math.PI / 2].map((r) => (
          <mesh key={r} rotation-x={-Math.PI / 2} rotation-z={r} position={[0, 0.006, 0]}>
            <planeGeometry args={[0.62, 0.004]} />
            <meshBasicMaterial color={color} transparent opacity={0.6} />
          </mesh>
        ))}
        {track.heading !== null && (
          // three.js Y-rotation is about +Z(K)… mapped: K (x,y) → three (x, z); a +θ heading in K is −θ about three's Y
          <group rotation-y={-track.heading}>
            <mesh rotation-x={-Math.PI / 2} position={[0.33, 0.008, 0]}>
              <planeGeometry args={[0.16, 0.018]} />
              <meshBasicMaterial color={color} transparent opacity={0.35 + 0.65 * track.headingConfidence} />
            </mesh>
            <mesh rotation-z={-Math.PI / 2} position={[0.44, 0.03, 0]}>
              <coneGeometry args={[0.05, 0.1, 3]} />
              <meshBasicMaterial color={color} transparent opacity={0.35 + 0.65 * track.headingConfidence} />
            </mesh>
          </group>
        )}
        <mesh position={[0, 1.0, 0]}>
          <cylinderGeometry args={[0.0025, 0.0025, 2.0, 4]} />
          <meshBasicMaterial color={color} transparent opacity={0.5} />
        </mesh>
      </group>
      {track.rawFloor && (
        <mesh rotation-x={-Math.PI / 2} position={[track.rawFloor.x, 0.007, track.rawFloor.y]}>
          <ringGeometry args={[0.018, 0.026, 12]} />
          <meshBasicMaterial color={C.cyan} />
        </mesh>
      )}
      {layers.labels && !split && <OperatorCallout />}
    </group>
  )
}

/** Fading EST trajectory with timestamped fixes. */
export function Trail({ windowMs = 15000 }: { windowMs?: number }) {
  const max = 600
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3))
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(max * 3), 3))
    g.setDrawRange(0, 0)
    return g
  }, [])
  const line = useMemo(() => new THREE.Line(geom, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true })), [geom])
  const [ticks, setTicks] = useState<{ t: number; x: number; y: number; age: number }[]>([])
  const lastTickUpdate = useRef(0)
  const teal = useMemo(() => new THREE.Color(C.teal), [])
  const bg = useMemo(() => new THREE.Color('#0a0e12'), [])

  useFrame(() => {
    const pos = geom.attributes.position as THREE.BufferAttribute
    const col = geom.attributes.color as THREE.BufferAttribute
    const tEnd = history.latestT()
    let n = 0
    const stride = Math.max(1, Math.ceil((windowMs / 33) / max))
    let k = 0
    const tk: { t: number; x: number; y: number; age: number }[] = []
    let nextTick = Math.ceil((tEnd - windowMs) / 3000) * 3000
    history.forEach(windowMs, (i, t) => {
      const x = history.cols.estX[i]
      const y = history.cols.estY[i]
      if (!Number.isFinite(x)) return
      if (t >= nextTick) {
        tk.push({ t, x, y, age: tEnd - t })
        nextTick += 3000
      }
      if (k++ % stride || n >= max) return
      pos.setXYZ(n, x, 0.012, y)
      const a = 1 - (tEnd - t) / windowMs
      const c = bg.clone().lerp(teal, a * a)
      col.setXYZ(n, c.r, c.g, c.b)
      n++
    })
    geom.setDrawRange(0, n)
    pos.needsUpdate = true
    col.needsUpdate = true
    geom.computeBoundingSphere()
    if (tEnd - lastTickUpdate.current > 250 || tEnd < lastTickUpdate.current) {
      lastTickUpdate.current = tEnd
      setTicks(tk.filter((x) => x.age > 1500))
    }
  })

  const labels = useApp((s) => s.layers.labels)
  return (
    <group>
      <primitive object={line} />
      {ticks.map((tk) => (
        <group key={tk.t}>
          <mesh rotation-x={-Math.PI / 2} position={[tk.x, 0.013, tk.y]}>
            <circleGeometry args={[0.018, 10]} />
            <meshBasicMaterial color={C.teal} transparent opacity={Math.max(0.15, 1 - tk.age / windowMs)} />
          </mesh>
          {labels && (
            <Label at={v3(tk.x, tk.y, 0.05)} className="text-[10px] opacity-75">
              −{(tk.age / 1000).toFixed(0)}s · {tk.x.toFixed(2)}, {tk.y.toFixed(2)}
            </Label>
          )}
        </group>
      ))}
    </group>
  )
}

/** Distance from the operator to every projectable face, measured on the floor. */
export function ProximityLines() {
  const cfg = useApp((s) => s.config)
  const frame = useApp((s) => s.frame)
  const module = useApp((s) => s.module)
  const labels = useApp((s) => s.layers.labels)
  const maxD = cfg.selection.maxDistanceM
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  const p = frame?.track.position
  if (!frame || !p) return null
  return (
    <group>
      {/* eligibility radius */}
      <mesh rotation-x={-Math.PI / 2} position={[p.x, 0.003, p.y]}>
        <ringGeometry args={[maxD - 0.006, maxD, 96]} />
        <meshBasicMaterial color={C.cyan} transparent opacity={0.22} />
      </mesh>
      {frame.proximity.map((e) => {
        const isActive = e.surfaceId === frame.selection.activeId
        const isCand = e.surfaceId === frame.selection.candidateId && frame.selection.phase === 'dwell'
        if (!e.eligible && module !== 'proximity') return null
        const face = faces.find((f) => f.id === e.surfaceId)
        if (!face || !Number.isFinite(e.distanceM)) return null
        const color = isActive ? C.cyan : isCand ? C.amber : e.eligible ? C.dim : C.rose
        const a = v3(p.x, p.y, 0.015)
        const b = v3(e.closest.x, e.closest.y, 0.015)
        return (
          <group key={e.surfaceId}>
            <Polyline points={[a, b]} color={color} opacity={isActive ? 1 : e.eligible ? 0.55 : 0.3} dashed={!e.eligible} />
            <Polyline points={[b, v3(b.x, b.y, face.center.z - face.height / 2)]} color={color} opacity={isActive ? 0.6 : 0.2} />
            {labels && (isActive || isCand || module === 'proximity') && (
              <Label at={v3((a.x + b.x) / 2, (a.y + b.y) / 2, 0.05)} tone={isActive ? 'accent' : isCand ? 'warn' : 'dim'}>
                {e.surfaceId} {e.distanceM.toFixed(3)} m{!e.eligible ? ` ✕ ${e.reason}` : ''}
              </Label>
            )}
          </group>
        )
      })}
    </group>
  )
}

/**
 * Floating callout above the tracked operator. Minimizes to a pill; the same
 * numbers are always in the sidebar's Operator section.
 */
function OperatorCallout() {
  const f = useApp((s) => s.frame)
  const minimized = useApp((s) => s.operatorCalloutMinimized)
  if (!f?.track.position) return null
  const tr = f.track
  const p = tr.position!
  const speed = tr.velocity ? Math.hypot(tr.velocity.x, tr.velocity.y) : 0
  const act = f.proximity.find((e) => e.surfaceId === f.selection.activeId)
  const err = f.truth ? Math.hypot(p.x - f.truth.position.x, p.y - f.truth.position.y) : null
  const statusCls = tr.status === 'confirmed' ? 'text-teal' : tr.status === 'coasting' ? 'text-amber' : 'text-cyan'
  const dot = <span className={`inline-block h-[8px] w-[8px] shrink-0 rounded-full ${tr.status === 'confirmed' ? 'bg-teal' : 'bg-amber'}`} />
  const row = (k: string, v: string, cls = 'text-fg') => (
    <div className="flex gap-4">
      <span className="w-14 text-fg-mute">{k}</span>
      <span className={`tnum ml-auto ${cls}`}>{v}</span>
    </div>
  )
  const toggle = (
    <button
      type="button"
      onClick={() => app.setOperatorCalloutMinimized(!minimized)}
      title={minimized ? 'Expand operator details' : 'Minimize (details stay in the sidebar)'}
      aria-label={minimized ? 'Expand operator details' : 'Minimize operator details'}
      className="pointer-events-auto -my-0.5 ml-1 rounded-[2px] px-1 font-mono text-[12px] leading-none text-fg-mute hover:bg-ink-800 hover:text-fg"
    >
      {minimized ? '+' : '–'}
    </button>
  )
  return (
    <Html position={[p.x, 2.35, p.y]} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none' }}>
      <div className="flex flex-col items-center">
        {minimized ? (
          <div className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-cyan/50 bg-ink-900/90 py-1 pl-2.5 pr-1.5 font-mono text-[11px] text-fg shadow-xl backdrop-blur">
            {dot}#{tr.id}
            <span className="text-cyan">{act ? act.surfaceId : '—'}</span>
            {toggle}
          </div>
        ) : (
          <div className="min-w-[200px] rounded-[3px] border border-cyan/50 bg-ink-900/90 px-3 py-2 font-mono text-[11.5px] leading-[18px] shadow-xl backdrop-blur">
            <div className="mb-1 flex items-center gap-2 font-sans text-[13px] text-fg">
              {dot}
              Operator #{tr.id}
              <span className={`ml-auto font-mono text-[10.5px] uppercase ${statusCls}`}>{tr.status}</span>
              {toggle}
            </div>
            {row('POS', `${p.x.toFixed(3)}, ${p.y.toFixed(3)} m`)}
            {row('VEL', `${speed.toFixed(2)} m/s`)}
            {row('FACING', tr.heading === null ? '—' : `${((((tr.heading * 180) / Math.PI) + 360) % 360).toFixed(0)}° · ${tr.headingConfidence.toFixed(2)}`, tr.headingConfidence < 0.3 ? 'text-fg-mute' : 'text-teal')}
            {row('SURFACE', act ? `${act.surfaceId} · ${act.distanceM.toFixed(2)} m` : '—', 'text-cyan')}
            {err !== null && row('ε', `${Math.round(err * 1000)} mm`, err > 0.15 ? 'text-amber' : 'text-violet')}
          </div>
        )}
        <div className={`${minimized ? 'h-3' : 'h-5'} w-px bg-cyan/60`} />
      </div>
    </Html>
  )
}
