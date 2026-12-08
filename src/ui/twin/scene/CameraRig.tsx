import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { buildCameraModel, inFrame, pixelRay, projectPoint } from '../../../spatial/camera'
import { toThree } from '../../../spatial/frames'
import { add3, rayPlane, scale3, v3 } from '../../../spatial/vec'
import { useApp } from '../../../state/store'
import { C } from '../../common/theme'
import { makeFloorTexture } from './floorTexture'
import { Label, Polyline } from './util'



export function CameraRig() {
  const cfg = useApp((s) => s.config)
  const layers = useApp((s) => s.layers)
  const showLabel = useApp((s) => s.module === 'vision' || s.module === 'calibration' || s.module === 'kitchen')
  const cam = useMemo(() => buildCameraModel(cfg.camera), [cfg.camera])
  const { width: W, height: H } = cfg.camera.resolution

  const rays = useMemo(() => {
    const corners = [
      { u: 0, v: 0 },
      { u: W, v: 0 },
      { u: W, v: H },
      { u: 0, v: H },
    ]
    return corners.map((px) => {
      const dir = pixelRay(cam, px)
      const hit = rayPlane(cam.position, dir, v3(0, 0, 0), v3(0, 0, 1))
      const far = hit && Math.hypot(hit.x - cam.position.x, hit.y - cam.position.y) < 7 ? hit : add3(cam.position, scale3(dir, 4.5))
      return { dir, far, near: add3(cam.position, scale3(dir, 0.28)) }
    })
  }, [cam, W, H])

  const coverage = useMemo(() => {
    const cell = 0.05
    const cols = Math.ceil(cfg.room.width / cell - 1e-6)
    const rows = Math.ceil(cfg.room.depth / cell - 1e-6)
    const tex = makeFloorTexture(cols, rows, (c, r) => {
      const x = (c + 0.5) * cell
      const y = (r + 0.5) * cell
      const foot = projectPoint(cam, v3(x, y, 0))
      const head = projectPoint(cam, v3(x, y, cfg.occupant.heightM))
      const footIn = !!foot && inFrame(cam, foot)
      const headIn = !!head && inFrame(cam, head)
      if (footIn && headIn) return [34, 211, 238, 34]
      if (footIn || headIn) return [245, 185, 66, 40]
      return [242, 84, 91, 26]
    })
    return { tex, w: cols * cell, d: rows * cell }
  }, [cam, cfg.room, cfg.occupant.heightM])
  useEffect(() => () => coverage.tex.dispose(), [coverage])

  const lookAt = useMemo(() => new THREE.Vector3(...toThree(cfg.camera.target)), [cfg.camera.target])

  return (
    <group>
      <group position={toThree(cfg.camera.position)} ref={(g) => g?.lookAt(lookAt)}>
        <mesh>
          <boxGeometry args={[0.09, 0.06, 0.07]} />
          <meshStandardMaterial color="#1d2730" />
        </mesh>
        <mesh position={[0, 0, 0.045]} rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.022, 0.022, 0.03, 20]} />
          <meshStandardMaterial color={C.cyan} emissive={C.cyan} emissiveIntensity={0.4} />
        </mesh>
      </group>
      {layers.cameraFov && (
        <group>
          {rays.map((r, i) => (
            <Polyline key={i} points={[cam.position, r.far]} color={C.cyan} opacity={0.35} />
          ))}
          <Polyline points={[...rays.map((r) => r.near), rays[0].near]} color={C.cyan} opacity={0.9} />
          <Polyline points={[...rays.map((r) => r.far), rays[0].far]} color={C.cyan} opacity={0.25} dashed />
          <Polyline points={[cam.position, cfg.camera.target]} color={C.cyan} opacity={0.18} dashed />
        </group>
      )}
      {layers.coverage && (
        <mesh rotation-x={-Math.PI / 2} position={[coverage.w / 2, 0.003, coverage.d / 2]} renderOrder={1}>
          <planeGeometry args={[coverage.w, coverage.d]} />
          <meshBasicMaterial map={coverage.tex} transparent depthWrite={false} />
        </mesh>
      )}
      {showLabel && (
        <Label pill at={add3(cfg.camera.position, v3(0, 0, 0.12))} tone="accent">
          {cfg.camera.id} · {cfg.camera.hfovDeg.toFixed(0)}°×{cam.vfovDeg.toFixed(0)}° · {W}×{H}
        </Label>
      )}
    </group>
  )
}
