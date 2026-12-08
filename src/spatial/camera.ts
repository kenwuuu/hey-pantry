import type { Mat3, Pixel, Vec2, Vec3 } from '../contracts/geometry'
import type { CameraSpec } from '../contracts/kitchen'
import { cross3, dot3, norm3, rad, scale3, sub3, v3 } from './vec'

/**
 * Pinhole camera model in OpenCV convention: camera x right, y down, z forward.
 * p_cam = R · (p_world − C);  u = fx·x/z + cx;  v = fy·y/z + cy
 */
export interface CameraModel {
  spec: CameraSpec
  fx: number
  fy: number
  cx: number
  cy: number
  /** Rows are the camera right, down and forward axes in the kitchen frame. */
  right: Vec3
  down: Vec3
  forward: Vec3
  position: Vec3
  vfovDeg: number
}

export function buildCameraModel(spec: CameraSpec): CameraModel {
  const { width, height } = spec.resolution
  const fx = width / 2 / Math.tan(rad(spec.hfovDeg) / 2)
  const forward = norm3(sub3(spec.target, spec.position))
  const worldUp = v3(0, 0, 1)
  // kitchen frame is left-handed: right = cross(up, forward)
  const right = norm3(cross3(worldUp, forward))
  // image down is the component of -up orthogonal to forward
  const up = norm3(sub3(worldUp, scale3(forward, dot3(worldUp, forward))))
  const down = scale3(up, -1)
  const vfovDeg = (2 * Math.atan(height / 2 / fx) * 180) / Math.PI
  return { spec, fx, fy: fx, cx: width / 2, cy: height / 2, right, down, forward, position: spec.position, vfovDeg }
}

export function worldToCamera(cam: CameraModel, p: Vec3): Vec3 {
  const d = sub3(p, cam.position)
  return v3(dot3(d, cam.right), dot3(d, cam.down), dot3(d, cam.forward))
}

/** Projects a kitchen-frame point to pixels. Null when behind the camera. */
export function projectPoint(cam: CameraModel, p: Vec3): Pixel | null {
  const c = worldToCamera(cam, p)
  if (c.z <= 0.01) return null
  return { u: (cam.fx * c.x) / c.z + cam.cx, v: (cam.fy * c.y) / c.z + cam.cy }
}

export function inFrame(cam: CameraModel, px: Pixel, pad = 0): boolean {
  return px.u >= -pad && px.v >= -pad && px.u <= cam.spec.resolution.width + pad && px.v <= cam.spec.resolution.height + pad
}

/** Back-projects a pixel to a unit ray direction in the kitchen frame. */
export function pixelRay(cam: CameraModel, px: Pixel): Vec3 {
  const x = (px.u - cam.cx) / cam.fx
  const y = (px.v - cam.cy) / cam.fy
  return norm3(v3(
    cam.right.x * x + cam.down.x * y + cam.forward.x,
    cam.right.y * x + cam.down.y * y + cam.forward.y,
    cam.right.z * x + cam.down.z * y + cam.forward.z,
  ))
}

/**
 * Exact floor→image homography implied by the camera model: H = K·[r1 r2 t].
 * Used by the simulator to place calibration markers and as the reference the
 * operator-calibrated homography is compared against.
 */
export function floorToImageHomography(cam: CameraModel): Mat3 {
  const t = v3(-dot3(cam.position, cam.right), -dot3(cam.position, cam.down), -dot3(cam.position, cam.forward))
  // columns r1 = R·ex, r2 = R·ey
  const r1 = v3(cam.right.x, cam.down.x, cam.forward.x)
  const r2 = v3(cam.right.y, cam.down.y, cam.forward.y)
  const K = [cam.fx, 0, cam.cx, 0, cam.fy, cam.cy, 0, 0, 1]
  const M = [r1.x, r2.x, t.x, r1.y, r2.y, t.y, r1.z, r2.z, t.z]
  const out = new Array(9).fill(0)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) out[i * 3 + j] += K[i * 3 + k] * M[k * 3 + j]
  return out as Mat3
}

/** Ground-truth pixel of a floor point (z = 0). */
export const projectFloor = (cam: CameraModel, p: Vec2) => projectPoint(cam, v3(p.x, p.y, 0))
