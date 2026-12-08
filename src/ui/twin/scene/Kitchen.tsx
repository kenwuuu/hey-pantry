import { Edges } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { CabinetSpec } from '../../../contracts/kitchen'
import { applianceBox, cabinetBox, countertopBox, doorOf, surfaceFace } from '../../../spatial/surfaces'
import { v3 } from '../../../spatial/vec'
import { app, useApp } from '../../../state/store'
import { stockStatus } from '../../../inventory/status'
import { C } from '../../common/theme'
import { Label, Polyline, boxTransform } from './util'
import { useFrame } from '@react-three/fiber'

export function Room() {
  const cfg = useApp((s) => s.config)
  const layers = useApp((s) => s.layers)
  const { width: W, depth: D, height: H } = cfg.room

  const grid = useMemo(() => {
    const minor: THREE.Vector3[] = []
    const major: THREE.Vector3[] = []
    for (let x = 0; x <= W + 1e-6; x += 0.1) {
      const arr = Math.abs(x / 0.5 - Math.round(x / 0.5)) < 1e-6 ? major : minor
      arr.push(new THREE.Vector3(x, 0.001, 0), new THREE.Vector3(x, 0.001, D))
    }
    for (let y = 0; y <= D + 1e-6; y += 0.1) {
      const arr = Math.abs(y / 0.5 - Math.round(y / 0.5)) < 1e-6 ? major : minor
      arr.push(new THREE.Vector3(0, 0.001, y), new THREE.Vector3(W, 0.001, y))
    }
    return { minor: new THREE.BufferGeometry().setFromPoints(minor), major: new THREE.BufferGeometry().setFromPoints(major) }
  }, [W, D])

  return (
    <group>
      {/* floor */}
      <mesh rotation-x={-Math.PI / 2} position={[W / 2, 0, D / 2]} receiveShadow>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color="#173550" roughness={0.9} />
      </mesh>
      {/* back + left + right walls (back face only so the room stays readable from outside) */}
      <mesh position={[W / 2, H / 2, 0]}>
        <planeGeometry args={[W, H]} />
        <meshStandardMaterial color="#14304a" side={THREE.FrontSide} />
      </mesh>
      <mesh position={[0, H / 2, D / 2]} rotation-y={Math.PI / 2}>
        <planeGeometry args={[D, H]} />
        <meshStandardMaterial color="#122b43" side={THREE.FrontSide} />
      </mesh>
      <mesh position={[W, H / 2, D / 2]} rotation-y={-Math.PI / 2}>
        <planeGeometry args={[D, H]} />
        <meshStandardMaterial color="#122b43" side={THREE.FrontSide} />
      </mesh>
      <Polyline points={[v3(0, 0, H), v3(W, 0, H), v3(W, D, H), v3(0, D, H), v3(0, 0, H)]} color={C.lineStrong} opacity={0.6} />
      <Polyline points={[v3(0, D, 0), v3(0, D, H)]} color={C.lineStrong} opacity={0.6} />
      <Polyline points={[v3(W, D, 0), v3(W, D, H)]} color={C.lineStrong} opacity={0.6} />
      <Polyline points={[v3(0, 0, 0), v3(W, 0, 0), v3(W, D, 0), v3(0, D, 0), v3(0, 0, 0)]} color={C.lineStrong} />

      {layers.grid && (
        <group>
          <lineSegments geometry={grid.minor}>
            <lineBasicMaterial color="#3a6489" transparent opacity={0.35} />
          </lineSegments>
          <lineSegments geometry={grid.major}>
            <lineBasicMaterial color="#4f7fab" transparent opacity={0.7} />
          </lineSegments>
          {/* axes at the kitchen origin */}
          <Polyline points={[v3(0, 0, 0.002), v3(0.6, 0, 0.002)]} color={C.cyan} />
          <Polyline points={[v3(0, 0, 0.002), v3(0, 0.6, 0.002)]} color={C.teal} />
          <Polyline points={[v3(0, 0, 0), v3(0, 0, 0.6)]} color={C.fg} />
        </group>
      )}
      {layers.annotations && (
        <group>
          <Label at={v3(0.68, 0, 0.02)} tone="accent">+X</Label>
          <Label at={v3(0, 0.68, 0.02)} tone="teal">+Y</Label>
          <Label at={v3(0, 0, 0.68)} tone="fg">+Z</Label>
          <DimensionLine a={v3(0, D + 0.25, 0)} b={v3(W, D + 0.25, 0)} label={`${W.toFixed(3)} m`} />
          <DimensionLine a={v3(W + 0.25, 0, 0)} b={v3(W + 0.25, D, 0)} label={`${D.toFixed(3)} m`} />
          <DimensionLine a={v3(W + 0.25, 0, 0)} b={v3(W + 0.25, 0, H)} label={`${H.toFixed(3)} m`} />
        </group>
      )}
    </group>
  )
}

function DimensionLine({ a, b, label }: { a: ReturnType<typeof v3>; b: ReturnType<typeof v3>; label: string }) {
  const mid = v3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
  return (
    <group>
      <Polyline points={[a, b]} color={C.mute} />
      <Label at={mid}>{label}</Label>
    </group>
  )
}

export function Fixtures() {
  const cfg = useApp((s) => s.config)
  return (
    <group>
      {cfg.countertops.map((ct) => {
        const t = boxTransform(countertopBox(ct, cfg))
        return (
          <mesh key={ct.id} position={t.position}>
            <boxGeometry args={t.size} />
            <meshStandardMaterial color="#2b4a68" roughness={0.55} />
            <Edges color="#6189b0" />
          </mesh>
        )
      })}
      {cfg.appliances.map((a) => {
        const t = boxTransform(applianceBox(a, cfg))
        const color = a.kind === 'fridge' ? '#2c4561' : a.kind === 'range' ? '#1f344b' : a.kind === 'sink' ? '#1a3148' : '#2a425c'
        const b = applianceBox(a, cfg)
        return (
          <group key={a.id}>
            <mesh position={t.position}>
              <boxGeometry args={t.size} />
              <meshStandardMaterial color={color} roughness={0.5} metalness={0.3} />
              <Edges color="#6a8fb3" />
            </mesh>
            {a.kind === 'range' &&
              [0.25, 0.75].flatMap((fx) =>
                [0.3, 0.7].map((fy) => (
                  <mesh key={`${fx}${fy}`} position={[b.min.x + (b.max.x - b.min.x) * fx, b.max.z + 0.003, b.min.y + (b.max.y - b.min.y) * fy]} rotation-x={-Math.PI / 2}>
                    <ringGeometry args={[0.06, 0.085, 32]} />
                    <meshBasicMaterial color="#5b7fa3" />
                  </mesh>
                )),
              )}
          </group>
        )
      })}
    </group>
  )
}

export function Cabinets() {
  const cfg = useApp((s) => s.config)
  return (
    <group>
      {cfg.cabinets.map((c) => (
        <Cabinet key={c.id} c={c} />
      ))}
    </group>
  )
}

function Cabinet({ c }: { c: CabinetSpec }) {
  const cfg = useApp((s) => s.config)
  const activeId = useApp((s) => s.frame?.selection.activeId ?? null)
  const candidateId = useApp((s) => (s.frame?.selection.phase === 'dwell' ? s.frame.selection.candidateId : null))
  const highlightId = useApp((s) => s.frame?.selection.highlightId ?? null)
  const focusId = useApp((s) => s.focusCabinetId)
  const pinnedId = useApp((s) => s.frame?.selection.pinnedId ?? null)
  const layers = useApp((s) => s.layers)
  const counts = useApp((s) => {
    const items = s.inventory.filter((i) => i.cabinetId === c.id)
    const flagged = items.filter((i) => stockStatus(i) !== 'ok').length
    return `${items.length}/${flagged}`
  })
  const nFlagged = Number(counts.split('/')[1])
  const t = boxTransform(cabinetBox(c, cfg))
  const face = c.projectable ? surfaceFace(c, cfg) : null
  const isActive = activeId === c.id
  const isCandidate = candidateId === c.id
  const isHighlight = highlightId === c.id
  const isFocus = focusId === c.id
  const edge = isHighlight ? C.teal : isActive ? C.cyan : isCandidate ? C.amber : isFocus ? C.fg : c.projectable ? '#6c9bc6' : '#45678a'
  const matRef = useRef<THREE.MeshStandardMaterial>(null)

  useFrame(({ clock }) => {
    if (!matRef.current) return
    const pulse = isHighlight ? 0.5 + 0.5 * Math.sin(clock.elapsedTime * 6) : 0
    matRef.current.emissive.set(isHighlight ? C.teal : isFocus ? '#ffffff' : C.cyan)
    matRef.current.emissiveIntensity = isHighlight ? 0.12 + pulse * 0.18 : isFocus ? 0.05 : isActive ? 0.06 : 0
  })

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    app.set({ focusCabinetId: focusId === c.id ? null : c.id })
  }

  return (
    <group>
      <mesh position={t.position} onClick={onClick} onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'pointer' }} onPointerOut={() => { document.body.style.cursor = '' }}>
        <boxGeometry args={t.size} />
        <meshStandardMaterial ref={matRef} color={c.projectable ? '#23415f' : '#1c344d'} roughness={0.7} />
        <Edges color={edge} />
      </mesh>
      <DoorDetail c={c} />
      {face && layers.labels && (
        <Label at={v3(face.center.x + face.normal.x * 0.02, face.center.y + face.normal.y * 0.02, (c.projectionBand?.top ?? c.elevation + c.height) + 0.08)} tone={isActive ? 'accent' : isHighlight ? 'teal' : 'dim'} pill>
          {c.label}
          {pinnedId === c.id ? ' ⌖PIN' : ''}

          {nFlagged > 0 && <span className="text-amber"> !{nFlagged}</span>}
        </Label>
      )}
    </group>
  )
}

/** Door seams, shaker frames and pulls drawn on the cabinet front. */
function DoorDetail({ c }: { c: CabinetSpec }) {
  const cfg = useApp((s) => s.config)
  const d = doorOf(c)
  const b = cabinetBox(c, cfg)
  const out = 0.004
  // point on the front face at `a` metres along the wall from the cabinet start, height z
  const at = (a: number, z: number) => {
    const w = c.offset + a
    if (c.wall === 'back') return v3(w, b.max.y + out, z)
    if (c.wall === 'left') return v3(b.max.x + out, w, z)
    return v3(b.min.x - out, w, z)
  }
  const z0 = c.elevation
  const z1 = c.elevation + c.height
  const doorW = c.width / d.count
  const lines: ReturnType<typeof v3>[][] = []
  if (d.count === 2) lines.push([at(doorW, z0), at(doorW, z1)])
  if (d.style === 'shaker') {
    for (let k = 0; k < d.count; k++) {
      const a0 = k * doorW + d.railM
      const a1 = (k + 1) * doorW - d.railM
      const zb = z0 + d.railM
      const zt = z1 - d.railM
      if (a1 > a0 && zt > zb) lines.push([at(a0, zb), at(a1, zb), at(a1, zt), at(a0, zt), at(a0, zb)])
    }
  }
  if (d.style === 'glass') {
    for (let k = 0; k < d.count; k++) lines.push([at(k * doorW + 0.05, z0 + 0.05), at((k + 1) * doorW - 0.05, z1 - 0.05)])
  }
  // pulls: 12 cm bars 4 cm in from their edge; two-door cabinets get one per door near the seam
  const pulls: ReturnType<typeof v3>[][] = []
  const bar = 0.12
  const inset = 0.04
  if (d.handle === 'bottom' || d.handle === 'top') {
    const z = d.handle === 'bottom' ? z0 + inset : z1 - inset
    const centres = d.count === 2 ? [doorW - 0.1, doorW + 0.1] : [c.width / 2]
    for (const m of centres) pulls.push([at(m - bar / 2, z), at(m + bar / 2, z)])
  } else if (d.handle === 'left' || d.handle === 'right') {
    const zc = c.kind === 'upper' ? z0 + 0.12 : c.kind === 'base' ? z1 - 0.12 : (z0 + z1) / 2
    // "left"/"right" as seen facing the door; facing the left wall, +along is to the viewer's left
    const viewerRightIsPlus = c.wall !== 'left'
    const atRight = (d.handle === 'right') === viewerRightIsPlus
    const a = atRight ? c.width - inset : inset
    pulls.push([at(a, zc - bar / 2), at(a, zc + bar / 2)])
  }
  if (!lines.length && !pulls.length) return null
  return (
    <group>
      {lines.map((pts, i) => (
        <Polyline key={`l${i}`} points={pts} color="#7fa4c8" opacity={0.75} />
      ))}
      {pulls.map((pts, i) => (
        <Polyline key={`p${i}`} points={pts} color="#d6e2ee" opacity={0.95} />
      ))}
    </group>
  )
}
