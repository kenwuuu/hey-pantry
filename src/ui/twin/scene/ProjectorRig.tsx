import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { Quad, Vec3 } from '../../../contracts/geometry'
import { toThree } from '../../../spatial/frames'
import { projectorPose } from '../../../spatial/projector'
import { cabinetFront } from '../../../spatial/surfaces'
import { add3, scale3, v3 } from '../../../spatial/vec'
import { app, useApp } from '../../../state/store'
import { buildContentSpec, contentKey } from '../../common/content'
import { drawProjectionContent } from '../../common/projectionContent'
import { C } from '../../common/theme'
import { WALL_SURFACE_ID } from '../../../contracts/kitchen'
import { wallBandCorners, wallWindowCorners } from '../../../spatial/wallSurface'
import { useWallWindow } from '../../../state/wallWindow'
import { Label, Polyline } from './util'

export function ProjectorRig() {
  const cfg = useApp((s) => s.config)
  const layers = useApp((s) => s.layers)
  const showLabel = useApp((s) => s.module === 'projection' || s.module === 'calibration' || s.module === 'kitchen')
  const proj = useApp((s) => s.frame?.projector ?? null)
  const headRef = useRef<THREE.Group>(null)
  const beamRef = useRef<THREE.Mesh>(null)
  const linesRef = useRef<THREE.LineSegments>(null)
  const footRef = useRef<THREE.LineLoop>(null)
  const P = cfg.projector.position
  const onWall = cfg.projectionTarget === 'wall' && !!cfg.wallSurface

  const beamGeom = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4 * 3 * 3), 3))
    return g
  }, [])
  const lineGeom = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(8 * 3), 3))
    return g
  }, [])
  const footGeom = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4 * 3), 3))
    return g
  }, [])

  useFrame(() => {
    const f = app.get().frame
    if (!f) return
    const p = f.projector
    const pose = projectorPose(cfg.projector, p.panDeg, p.tiltDeg)
    headRef.current?.lookAt(new THREE.Vector3(...toThree(add3(P, pose.forward))))
    const fp = p.footprint
    const visible = !!fp && layers.frustum
    for (const r of [beamRef, linesRef, footRef]) if (r.current) r.current.visible = visible
    if (!fp || !visible) return
    const o = toThree(P)
    const c = fp.map(toThree)
    const beam = beamGeom.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < 4; i++) {
      const a = c[i]
      const b = c[(i + 1) % 4]
      beam.setXYZ(i * 3, ...o)
      beam.setXYZ(i * 3 + 1, ...a)
      beam.setXYZ(i * 3 + 2, ...b)
    }
    beam.needsUpdate = true
    beamGeom.computeBoundingSphere()
    const ln = lineGeom.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < 4; i++) {
      ln.setXYZ(i * 2, ...o)
      ln.setXYZ(i * 2 + 1, ...c[i])
    }
    ln.needsUpdate = true
    lineGeom.computeBoundingSphere()
    const ft = footGeom.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < 4; i++) ft.setXYZ(i, ...c[i])
    ft.needsUpdate = true
    footGeom.computeBoundingSphere()
    const beamMat = beamRef.current?.material as THREE.MeshBasicMaterial | undefined
    if (beamMat) beamMat.opacity = p.shutterOpen ? 0.07 : 0.025
  })

  return (
    <group>
      <group position={toThree(P)}>
        {/* ceiling mount + yoke */}
        <mesh position={[0, 0.03, 0]}>
          <cylinderGeometry args={[0.05, 0.05, 0.03, 20]} />
          <meshStandardMaterial color="#1d2730" />
        </mesh>
        <group ref={headRef}>
          <mesh>
            <boxGeometry args={[0.16, 0.07, 0.13]} />
            <meshStandardMaterial color="#1a232c" />
          </mesh>
          <mesh position={[0.035, 0, 0.07]} rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[0.022, 0.026, 0.02, 20]} />
            <meshStandardMaterial color={C.teal} emissive={C.teal} emissiveIntensity={proj?.shutterOpen ? 0.9 : 0.15} />
          </mesh>
        </group>
      </group>
      <mesh ref={beamRef} geometry={beamGeom} renderOrder={2}>
        <meshBasicMaterial color={C.teal} transparent opacity={0.07} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <lineSegments ref={linesRef} geometry={lineGeom}>
        <lineBasicMaterial color={C.teal} transparent opacity={0.45} />
      </lineSegments>
      <lineLoop ref={footRef} geometry={footGeom}>
        <lineBasicMaterial color={C.teal} />
      </lineLoop>
      {onWall ? <WallContent /> : <ProjectedContent />}
      {showLabel && proj && (
        <Label pill at={add3(P, v3(0, 0, 0.14))} tone="teal">
          {cfg.projector.id} · pan {proj.panDeg.toFixed(1)}° tilt {proj.tiltDeg.toFixed(1)}°{proj.slewing ? ' · SLEW' : ''}
        </Label>
      )}
      {showLabel && proj?.footprint && proj.surfaceId && layers.frustum && (
        <Label at={midpoint(proj.footprint)} tone="teal" className="opacity-80">
          {proj.throwM.toFixed(2)} m · {proj.pxPerCm.toFixed(1)} px/cm · {Math.round(proj.projectedLux)} lx
        </Label>
      )}
    </group>
  )
}

function midpoint(q: Quad<Vec3>): Vec3 {
  return v3((q[0].x + q[1].x) / 2, (q[0].y + q[1].y) / 2, (q[0].z + q[1].z) / 2 + 0.05)
}

/**
 * The recipe content as it lands on the door: the same canvas the 2D preview
 * draws, mapped onto the door's content rectangle and faded by the shutter.
 */
function ProjectedContent() {
  const cfg = useApp((s) => s.config)
  const surfaceId = useApp((s) => s.frame?.projector.surfaceId ?? null)
  const quad = useApp((s) => s.frame?.projector.contentQuad ?? null)
  const key = useApp((s) => contentKey(buildContentSpec(s, s.frame?.projector.surfaceId ?? null)))
  const matRef = useRef<THREE.MeshBasicMaterial>(null)
  const canvas = useMemo(() => document.createElement('canvas'), [])
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 4
    return t
  }, [canvas])
  useEffect(() => () => texture.dispose(), [texture])

  useEffect(() => {
    const spec = buildContentSpec(app.get(), surfaceId)
    if (!spec) return
    const W = 640
    const H = Math.round((W * spec.heightM) / spec.widthM)
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (ctx) drawProjectionContent(ctx, W, H, spec)
    texture.needsUpdate = true
  }, [key, surfaceId, canvas, texture])

  const geom = useMemo(() => {
    if (!quad) return null
    const face = cfg.cabinets.find((c) => c.id === surfaceId)
    if (!face) return null
    // lift 3 mm off the door along its normal
    const n = cabinetFront(face, cfg.room.width).normal
    const pts = quad.map((p) => toThree(add3(p, scale3(n, 0.003))))
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...pts[0], ...pts[1], ...pts[2], ...pts[3]]), 3))
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2))
    g.setIndex([0, 3, 1, 1, 3, 2])
    return g
    // quad corners only change when the surface or its geometry changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surfaceId, cfg, quad?.[0].x, quad?.[0].y, quad?.[0].z, quad?.[2].x, quad?.[2].z])

  useFrame((_, dt) => {
    const m = matRef.current
    if (!m) return
    const open = app.get().frame?.projector.shutterOpen ?? false
    const target = open ? 1 : 0
    m.opacity += (target - m.opacity) * Math.min(1, dt * (open ? 7 : 14))
  })

  if (!geom) return null
  return (
    <mesh geometry={geom} renderOrder={3}>
      <meshBasicMaterial ref={matRef} map={texture} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
    </mesh>
  )
}

/** Wall mode: the band outline and the recipe window gliding along it. */
function WallContent() {
  const cfg = useApp((s) => s.config)
  const centre = useWallWindow((s) => s.centre)
  const key = useApp((s) => contentKey(buildContentSpec(s, WALL_SURFACE_ID)))
  const canvas = useMemo(() => document.createElement('canvas'), [])
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 4
    return t
  }, [canvas])
  useEffect(() => () => texture.dispose(), [texture])

  useEffect(() => {
    const spec = buildContentSpec(app.get(), WALL_SURFACE_ID)
    if (!spec) return
    canvas.width = 640
    canvas.height = Math.round((640 * spec.heightM) / spec.widthM)
    const ctx = canvas.getContext('2d')
    if (ctx) drawProjectionContent(ctx, canvas.width, canvas.height, spec)
    texture.needsUpdate = true
  }, [key, canvas, texture])

  const w = cfg.wallSurface!
  const band = useMemo(() => wallBandCorners(cfg, w), [cfg, w])
  const geom = useMemo(() => {
    const q = wallWindowCorners(cfg, w, centre ?? w.offset + w.width / 2).map(toThree)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...q[0], ...q[1], ...q[2], ...q[3]]), 3))
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2))
    g.setIndex([0, 3, 1, 1, 3, 2])
    return g
  }, [cfg, w, centre])
  useEffect(() => () => geom.dispose(), [geom])

  return (
    <group>
      <Polyline points={[...band, band[0]]} color={C.cyan} opacity={0.45} dashed />
      <mesh geometry={geom} renderOrder={3}>
        <meshBasicMaterial map={texture} transparent side={THREE.DoubleSide} depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  )
}
