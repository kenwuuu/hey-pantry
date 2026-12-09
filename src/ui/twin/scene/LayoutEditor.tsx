import { Edges } from '@react-three/drei'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { markersFromCamera } from '../../../config/defaultKitchen'
import type { Vec2, Vec3 } from '../../../contracts/geometry'
import type { CabinetSpec, KitchenConfig } from '../../../contracts/kitchen'
import { toThree } from '../../../spatial/frames'
import { alongWall, overlappingCabinets, placeCabinet, placeDevice, placeElevation } from '../../../spatial/layout'
import { cabinetAngle, cabinetBox } from '../../../spatial/surfaces'
import { v2, v3 } from '../../../spatial/vec'
import { app, useApp } from '../../../state/store'
import { C } from '../../common/theme'
import { CabinetGeometry, boxTransform } from './util'

/**
 * Drag-to-place editing for the twin. Rendered only in layout-edit mode: it
 * lays invisible pick proxies over cabinets, the camera, the camera's aim
 * point and the projector, so the regular scene components stay untouched.
 *
 * During a drag the store's config is previewed every move (so the whole
 * twin, FOV, frustum and zones follow), the provider is updated at ~8 Hz,
 * and the result is persisted with an undo entry on release.
 */

type Readout = { at: Vec3; title: string; lines: string[]; warn?: string }

/** Kitchen-frame point where a ray meets a plane (three.js coords in, K out). */
function hit(ray: THREE.Ray, plane: THREE.Plane): Vec3 | null {
  const p = new THREE.Vector3()
  return ray.intersectPlane(plane, p) ? v3(p.x, p.z, p.y) : null
}
const horizontalPlane = (zK: number) => new THREE.Plane(new THREE.Vector3(0, 1, 0), -zK)
/** Vertical plane through a three.js point, facing the viewer. */
function verticalPlane(e: ThreeEvent<PointerEvent>): THREE.Plane {
  const d = new THREE.Vector3()
  e.camera.getWorldDirection(d)
  d.y = 0
  if (d.lengthSq() < 1e-6) d.set(0, 0, 1)
  d.normalize()
  return new THREE.Plane().setFromNormalAndCoplanarPoint(d, e.point)
}

interface Session {
  before: KitchenConfig
  plane: THREE.Plane
  /** Computes the next config for a pointer ray; returns null to skip. */
  apply: (ray: THREE.Ray) => { cfg: KitchenConfig; readout: Readout } | null
  last: KitchenConfig | null
  lastSent: number
}

function useDrag(setReadout: SetReadout) {
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null
  const session = useRef<Session | null>(null)
  const [active, setActive] = useState(false)

  const begin = (e: ThreeEvent<PointerEvent>, make: (e: ThreeEvent<PointerEvent>) => Omit<Session, 'last' | 'lastSent'> | null) => {
    if (e.button !== 0) return
    const s = make(e)
    if (!s) return
    e.stopPropagation()
    ;(e.target as Element | null)?.setPointerCapture?.(e.pointerId)
    session.current = { ...s, last: null, lastSent: 0 }
    setActive(true)
    if (controls) controls.enabled = false
  }
  const move = (e: ThreeEvent<PointerEvent>) => {
    const s = session.current
    if (!s) return
    e.stopPropagation()
    const r = s.apply(e.ray)
    if (!r) return
    s.last = r.cfg
    app.previewConfig(r.cfg)
    setReadout(r.readout, true)
    const now = performance.now()
    if (now - s.lastSent > 120) {
      s.lastSent = now
      app.get().send({ type: 'config.update', config: r.cfg, preview: true })
    }
  }
  const end = (e: ThreeEvent<PointerEvent>) => {
    const s = session.current
    if (!s) return
    e.stopPropagation()
    ;(e.target as Element | null)?.releasePointerCapture?.(e.pointerId)
    session.current = null
    setActive(false)
    if (controls) controls.enabled = app.get().view.preset !== 'projector'
    if (s.last) app.commitLayout(s.last, s.before)
    setReadout(null)
  }
  return { active, begin, bind: { onPointerMove: move, onPointerUp: end, onPointerCancel: end } }
}

export function LayoutEditor() {
  const on = useApp((s) => s.layoutEdit)
  const [anchor, setAnchor] = useState<Vec3 | null>(null)
  if (!on) return null
  // readouts go to the HUD (always legible); the 3D side only marks the spot
  const setReadout = (r: Readout | null, dragging = false) => {
    app.set({ layoutReadout: r ? { title: r.title, lines: r.lines, warn: r.warn, dragging } : null })
    setAnchor(r ? r.at : null)
  }
  return (
    <group>
      <CabinetHandles setReadout={setReadout} />
      <CameraHandles setReadout={setReadout} />
      <ProjectorHandle setReadout={setReadout} />
      {anchor && <AnchorPin at={anchor} />}
    </group>
  )
}

type SetReadout = (r: Readout | null, dragging?: boolean) => void

const fmt3 = (p: Vec3) => `${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)} m`
const WALL_NAME = { back: 'back wall', left: 'left wall', right: 'right wall' } as const

// ───────────────────────────────────────────── cabinets

function CabinetHandles({ setReadout }: { setReadout: SetReadout }) {
  const cfg = useApp((s) => s.config)
  const overlaps = useMemo(() => overlappingCabinets(cfg), [cfg])
  return (
    <group>
      {cfg.cabinets.map((c) => (
        <CabinetHandle key={c.id} c={c} overlap={overlaps.has(c.id)} setReadout={setReadout} />
      ))}
    </group>
  )
}

function cabinetReadout(cfg: KitchenConfig, c: CabinetSpec, snappedTo: string | null): Readout {
  const b = cabinetBox(c, cfg)
  const overlap = overlappingCabinets(cfg).has(c.id)
  return {
    at: v3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z + 0.12),
    title: `${c.label} · ${WALL_NAME[c.wall]}`,
    lines: [
      `offset ${c.offset.toFixed(2)} m · width ${c.width.toFixed(2)} m`,
      `elevation ${c.elevation.toFixed(2)} m · top ${(c.elevation + c.height).toFixed(2)} m`,
      ...(snappedTo ? [`snapped to ${snappedTo}`] : []),
    ],
    warn: overlap ? 'overlaps another cabinet' : undefined,
  }
}

function CabinetHandle({ c, overlap, setReadout }: { c: CabinetSpec; overlap: boolean; setReadout: SetReadout }) {
  const cfg = useApp((s) => s.config)
  const focused = useApp((s) => s.focusCabinetId === c.id)
  const [hover, setHover] = useState(false)
  const drag = useDrag(setReadout)
  const t = boxTransform(cabinetBox(c, cfg))
  const angled = !!cabinetAngle(c)

  const onDown = (e: ThreeEvent<PointerEvent>) =>
    drag.begin(e, (ev) => {
      const before = app.get().config
      const cab = before.cabinets.find((x) => x.id === c.id)
      if (!cab) return null
      app.set({ focusCabinetId: c.id })
      const replace = (next: CabinetSpec) => ({ ...before, cabinets: before.cabinets.map((x) => (x.id === c.id ? next : x)) })
      if (ev.shiftKey) {
        // vertical drag: change elevation, keep the grab point under the cursor
        const plane = verticalPlane(ev)
        const z0 = ev.point.y
        return {
          before,
          plane,
          apply: (ray) => {
            const p = hit(ray, plane)
            if (!p) return null
            const elevation = placeElevation(before, cab, cab.elevation + (p.z - z0))
            const dz = elevation - cab.elevation
            // a custom projection band moves with the cabinet
            const projectionBand = cab.projectionBand ? { bottom: cab.projectionBand.bottom + dz, top: cab.projectionBand.top + dz } : undefined
            const next = { ...cab, elevation, projectionBand }
            const cfgN = replace(next)
            return { cfg: cfgN, readout: cabinetReadout(cfgN, next, null) }
          },
        }
      }
      const plane = horizontalPlane(cab.elevation + cab.height / 2)
      const p0 = hit(ev.ray, plane)
      if (!p0) return null
      const grab = alongWall(cab.wall, v2(p0.x, p0.y)) - cab.offset
      return {
        before,
        plane,
        apply: (ray) => {
          const p = hit(ray, plane)
          if (!p) return null
          const pl = placeCabinet(before, cab, v2(p.x, p.y), grab)
          const next = { ...cab, wall: pl.wall, offset: pl.offset }
          const cfgN = replace(next)
          return { cfg: cfgN, readout: cabinetReadout(cfgN, next, pl.snappedTo) }
        },
      }
    })

  const color = overlap ? C.amber : drag.active || hover ? C.cyan : focused ? C.fg : null
  return (
    <mesh
      position={angled ? [0, 0, 0] : t.position}
      onPointerDown={onDown}
      {...drag.bind}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHover(true)
        document.body.style.cursor = 'grab'
        if (!drag.active) setReadout(cabinetReadout(app.get().config, c, null))
      }}
      onPointerOut={() => {
        setHover(false)
        document.body.style.cursor = ''
        if (!drag.active) setReadout(null)
      }}
    >
      <CabinetGeometry cabinet={c} roomWidth={cfg.room.width} box={t} angled={angled} padding={0.012} />
      <meshBasicMaterial color={C.cyan} transparent opacity={drag.active ? 0.12 : hover ? 0.06 : 0} depthWrite={false} />
      {color && <Edges color={color} />}
    </mesh>
  )
}

// ───────────────────────────────────────────── devices

/** Drag a free point: horizontal at its own height, Shift = vertical. */
function deviceSession(
  ev: ThreeEvent<PointerEvent>,
  pos: Vec3,
  update: (before: KitchenConfig, p: Vec3) => KitchenConfig,
  readout: (cfg: KitchenConfig, p: Vec3) => Readout,
): Omit<Session, 'last' | 'lastSent'> | null {
  const before = app.get().config
  if (ev.shiftKey) {
    const plane = verticalPlane(ev)
    const z0 = ev.point.y
    return {
      before,
      plane,
      apply: (ray) => {
        const p = hit(ray, plane)
        if (!p) return null
        const np = placeDevice(before, v3(pos.x, pos.y, pos.z + (p.z - z0)))
        const cfgN = update(before, np)
        return { cfg: cfgN, readout: readout(cfgN, np) }
      },
    }
  }
  const plane = horizontalPlane(pos.z)
  const p0 = hit(ev.ray, plane)
  if (!p0) return null
  const grab: Vec2 = v2(pos.x - p0.x, pos.y - p0.y)
  return {
    before,
    plane,
    apply: (ray) => {
      const p = hit(ray, plane)
      if (!p) return null
      const np = placeDevice(before, v3(p.x + grab.x, p.y + grab.y, pos.z))
      const cfgN = update(before, np)
      return { cfg: cfgN, readout: readout(cfgN, np) }
    },
  }
}

function DeviceProxy({
  at,
  radius,
  color,
  onDown,
  bind,
  active,
  hoverReadout,
  setReadout,
  flat,
}: {
  at: Vec3
  radius: number
  color: string
  onDown: (e: ThreeEvent<PointerEvent>) => void
  bind: ReturnType<typeof useDrag>['bind']
  active: boolean
  hoverReadout: () => Readout
  setReadout: SetReadout
  flat?: boolean
}) {
  const [hover, setHover] = useState(false)
  const lit = active || hover
  return (
    <group position={toThree(at)}>
      <mesh
        onPointerDown={onDown}
        {...bind}
        onPointerOver={(e) => {
          e.stopPropagation()
          setHover(true)
          document.body.style.cursor = 'grab'
          if (!active) setReadout(hoverReadout())
        }}
        onPointerOut={() => {
          setHover(false)
          document.body.style.cursor = ''
          if (!active) setReadout(null)
        }}
      >
        <sphereGeometry args={[radius, 20, 14]} />
        <meshBasicMaterial color={color} transparent opacity={lit ? 0.28 : 0.1} depthWrite={false} />
      </mesh>
      {/* ring marks the handle even when idle */}
      <mesh rotation-x={-Math.PI / 2} position={[0, flat ? 0.004 : 0, 0]}>
        <ringGeometry args={[radius * 0.92, radius, 40]} />
        <meshBasicMaterial color={color} transparent opacity={lit ? 1 : 0.7} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {active && !flat && <DropLine height={at.z} color={color} />}
    </group>
  )
}

/** Plumb line to the floor while dragging a ceiling device, so its XY is readable. */
function DropLine({ height, color }: { height: number; color: string }) {
  return (
    <>
      <mesh position={[0, -height / 2, 0]}>
        <cylinderGeometry args={[0.004, 0.004, height, 6]} />
        <meshBasicMaterial color={color} transparent opacity={0.6} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, -height + 0.004, 0]}>
        <ringGeometry args={[0.05, 0.065, 32]} />
        <meshBasicMaterial color={color} />
      </mesh>
    </>
  )
}

function withCamera(before: KitchenConfig, camera: KitchenConfig['camera']): KitchenConfig {
  // Placeholder geometry: describing where the camera is also re-derives where
  // the floor markers appear in its image (a real install re-clicks them).
  const base = { ...before, camera }
  return { ...base, floorCalibration: markersFromCamera(base, before.floorCalibration.map((m) => ({ id: m.id, x: m.floor.x, y: m.floor.y }))) }
}

function CameraHandles({ setReadout }: { setReadout: SetReadout }) {
  const cam = useApp((s) => s.config.camera)
  const body = useDrag(setReadout)
  const aim = useDrag(setReadout)
  const bodyReadout = (cfg: KitchenConfig, p: Vec3): Readout => ({
    at: v3(p.x, p.y, p.z + 0.2),
    title: `${cfg.camera.id} · camera`,
    lines: [`position ${fmt3(p)}`, `aims at ${fmt3(cfg.camera.target)}`, 'markers re-projected'],
  })
  const aimReadout = (cfg: KitchenConfig, p: Vec3): Readout => ({
    at: v3(p.x, p.y, p.z + 0.25),
    title: `${cfg.camera.id} · aim point`,
    lines: [`target ${fmt3(p)}`],
  })
  return (
    <group>
      <DeviceProxy
        at={cam.position}
        radius={0.12}
        color={C.cyan}
        active={body.active}
        bind={body.bind}
        setReadout={setReadout}
        hoverReadout={() => bodyReadout(app.get().config, cam.position)}
        onDown={(e) => body.begin(e, (ev) => deviceSession(ev, cam.position, (b, p) => withCamera(b, { ...b.camera, position: p }), bodyReadout))}
      />
      <DeviceProxy
        at={cam.target}
        radius={0.1}
        color={C.cyan}
        flat
        active={aim.active}
        bind={aim.bind}
        setReadout={setReadout}
        hoverReadout={() => aimReadout(app.get().config, cam.target)}
        onDown={(e) => aim.begin(e, (ev) => deviceSession(ev, cam.target, (b, p) => withCamera(b, { ...b.camera, target: p }), aimReadout))}
      />
    </group>
  )
}

function ProjectorHandle({ setReadout }: { setReadout: SetReadout }) {
  const pos = useApp((s) => s.config.projector.position)
  const d = useDrag(setReadout)
  const readout = (cfg: KitchenConfig, p: Vec3): Readout => ({
    at: v3(p.x, p.y, p.z + 0.2),
    title: `${cfg.projector.id} · projector`,
    lines: [`position ${fmt3(p)}`, 'aim follows the active door'],
  })
  return (
    <DeviceProxy
      at={pos}
      radius={0.13}
      color={C.teal}
      active={d.active}
      bind={d.bind}
      setReadout={setReadout}
      hoverReadout={() => readout(app.get().config, pos)}
      onDown={(e) => d.begin(e, (ev) => deviceSession(ev, pos, (b, p) => ({ ...b, projector: { ...b.projector, position: p } }), readout))}
    />
  )
}

/** Small marker above the object the HUD readout refers to. */
function AnchorPin({ at }: { at: Vec3 }) {
  return (
    <mesh position={toThree(at)}>
      <octahedronGeometry args={[0.035]} />
      <meshBasicMaterial color={C.amber} />
    </mesh>
  )
}
