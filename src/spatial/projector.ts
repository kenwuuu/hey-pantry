import type { Mat3, Pixel, Quad, Vec3 } from '../contracts/geometry'
import type { ProjectorSpec } from '../contracts/kitchen'
import { estimateHomography } from './homography'
import type { SurfaceFace } from './surfaces'
import { add3, cross3, deg, dot3, len3, norm3, rad, rayPlane, scale3, sub3, v3 } from './vec'

/**
 * Projector optics on a pan/tilt mount.
 *
 * pan  0° looks toward the back wall (−Y); positive pans toward +X.
 * tilt 0° is horizontal; positive tilts down.
 * The lens may shift the image vertically (`lensOffset`); keystone is
 * corrected entirely by pre-warping the content into the raster.
 */
export interface ProjectorPose {
  forward: Vec3
  right: Vec3
  up: Vec3
  /** tan of half-angles. */
  th: number
  tv: number
  /** tan of the angle the image centre sits above the lens axis. */
  oy: number
}

export function aimAngles(position: Vec3, target: Vec3): { panDeg: number; tiltDeg: number } {
  const d = sub3(target, position)
  return { panDeg: deg(Math.atan2(d.x, -d.y)), tiltDeg: deg(Math.atan2(-d.z, Math.hypot(d.x, d.y))) }
}

export function projectorPose(spec: ProjectorSpec, panDeg: number, tiltDeg: number): ProjectorPose {
  const p = rad(panDeg)
  const t = rad(tiltDeg)
  const horiz = v3(Math.sin(p), -Math.cos(p), 0)
  const forward = norm3(add3(scale3(horiz, Math.cos(t)), v3(0, 0, -Math.sin(t))))
  const worldUp = v3(0, 0, 1)
  const right = norm3(cross3(worldUp, forward))
  const up = norm3(sub3(worldUp, scale3(forward, dot3(worldUp, forward))))
  const th = 0.5 / spec.throwRatio
  const tv = (th * spec.resolution.height) / spec.resolution.width
  return { forward, right, up, th, tv, oy: (spec.lensOffset ?? 0) * tv }
}

/**
 * Mount angles that put the image centre (not the lens axis) on `target`.
 * The shift is in the vertical plane of the axis, so it is a pure tilt offset.
 */
export function aimImageCenter(spec: ProjectorSpec, target: Vec3): { panDeg: number; tiltDeg: number } {
  const a = aimAngles(spec.position, target)
  const th = 0.5 / spec.throwRatio
  const oy = (spec.lensOffset ?? 0) * ((th * spec.resolution.height) / spec.resolution.width)
  return { panDeg: a.panDeg, tiltDeg: a.tiltDeg + deg(Math.atan(oy)) }
}

/** Unit direction of the frustum ray through normalised raster coords sx, sy ∈ [−1, 1] (sy up). */
export function frustumRay(pose: ProjectorPose, sx: number, sy: number): Vec3 {
  return norm3(add3(pose.forward, add3(scale3(pose.right, sx * pose.th), scale3(pose.up, sy * pose.tv + pose.oy))))
}

export function worldToProjectorPixel(spec: ProjectorSpec, pose: ProjectorPose, p: Vec3): Pixel | null {
  const d = sub3(p, spec.position)
  const z = dot3(d, pose.forward)
  if (z <= 0.01) return null
  const sx = dot3(d, pose.right) / z / pose.th
  const sy = (dot3(d, pose.up) / z - pose.oy) / pose.tv
  return { u: ((sx + 1) / 2) * spec.resolution.width, v: ((1 - sy) / 2) * spec.resolution.height }
}

function quadArea3(q: Quad<Vec3>): number {
  // planar quad area = |d1 × d2| / 2
  return len3(cross3(sub3(q[2], q[0]), sub3(q[3], q[1]))) / 2
}

function quadArea2(q: Quad<Pixel>): number {
  let s = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    s += a.u * b.v - b.u * a.v
  }
  return Math.abs(s) / 2
}

export interface ProjectionSolution {
  footprint: Quad<Vec3> | null
  contentQuad: Quad<Vec3>
  prewarpPixels: Quad<Pixel> | null
  prewarp: Mat3 | null
  contentFits: boolean
  throwM: number
  incidenceDeg: number
  pxPerCm: number
  projectedLux: number
  contrastRatio: number
}

/**
 * Solves the projection onto a surface for the current mount angles:
 * where the full raster lands, where the door content sits inside the raster
 * (the pre-warp), the resulting pixel density and illuminance.
 */
export function solveProjection(
  spec: ProjectorSpec,
  panDeg: number,
  tiltDeg: number,
  face: SurfaceFace,
  ambientLux: number,
): ProjectionSolution {
  const pose = projectorPose(spec, panDeg, tiltDeg)
  const corners: [number, number][] = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ]
  const hits = corners.map(([sx, sy]) => rayPlane(spec.position, frustumRay(pose, sx, sy), face.center, face.normal))
  const footprint = hits.every(Boolean) ? (hits as Quad<Vec3>) : null
  const px = face.content.map((c) => worldToProjectorPixel(spec, pose, c))
  const prewarpPixels = px.every(Boolean) ? (px as Quad<Pixel>) : null
  const { width: W, height: H } = spec.resolution
  const contentFits = !!prewarpPixels && prewarpPixels.every((p) => p.u >= 0 && p.v >= 0 && p.u <= W && p.v <= H)
  const prewarp = prewarpPixels
    ? estimateHomography(
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
          { x: 0, y: 1 },
        ],
        prewarpPixels.map((p) => ({ x: p.u, y: p.v })),
      )
    : null
  const toProj = sub3(spec.position, face.center)
  const throwM = len3(toProj)
  const incidenceDeg = deg(Math.acos(Math.min(1, Math.max(-1, dot3(norm3(toProj), face.normal)))))
  const contentAreaCm2 = face.contentWidth * face.contentHeight * 1e4
  const pxPerCm = prewarpPixels ? Math.sqrt(quadArea2(prewarpPixels) / contentAreaCm2) : 0
  const footprintArea = footprint ? quadArea3(footprint) : Infinity
  const projectedLux = spec.lumens / footprintArea
  const contrastRatio = (projectedLux + ambientLux) / Math.max(1, ambientLux)
  return {
    footprint,
    contentQuad: face.content,
    prewarpPixels,
    prewarp,
    contentFits,
    throwM,
    incidenceDeg,
    pxPerCm,
    projectedLux,
    contrastRatio,
  }
}
