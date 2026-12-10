import type { Pixel, Quad, Vec2, Vec3 } from '../contracts/geometry'
import type { KitchenConfig, WallSurfaceSpec } from '../contracts/kitchen'
import { applyHomography, rasterQuadHomography } from './homography'
import { fixedProjectorAim, projectorPose, worldToProjectorPixel } from './projector'
import { wallNormal } from './surfaces'
import { clamp, v3 } from './vec'

/** Window size on the band: full band height at the chosen aspect, never wider than the band. */
export function wallWindowSize(w: WallSurfaceSpec): { widthM: number; heightM: number } {
  const heightM = Math.max(0.01, w.top - w.bottom)
  return { widthM: Math.min(w.width, heightM * w.aspect), heightM }
}

/** Distance along the band's wall (same axis as cabinet offsets). */
export function alongWall(w: WallSurfaceSpec, p: Vec2): number {
  return w.wall === 'back' ? p.x : p.y
}

/** Range of window centres along the wall that keep the window on the band. */
export function wallCentreRange(w: WallSurfaceSpec): [number, number] {
  const half = wallWindowSize(w).widthM / 2
  return [w.offset + half, w.offset + w.width - half]
}

/** Where the window should sit for an operator at `p`: straight in front of them, kept on the band. */
export function wallWindowTarget(w: WallSurfaceSpec, p: Vec2): number {
  const [lo, hi] = wallCentreRange(w)
  return clamp(alongWall(w, p), lo, hi)
}

/** A point on the wall plane at distance `along` and height `z`. */
function wallPoint(cfg: KitchenConfig, w: WallSurfaceSpec, along: number, z: number): Vec3 {
  if (w.wall === 'back') return v3(along, 0, z)
  if (w.wall === 'left') return v3(0, along, z)
  return v3(cfg.room.width, along, z)
}

/** Fraction across the band in the viewer's left-to-right order (0 = viewer's left edge). */
function bandU(w: WallSurfaceSpec, along: number): number {
  const t = (along - w.offset) / w.width
  // facing the left wall, increasing y runs to the viewer's left
  return w.wall === 'left' ? 1 - t : t
}

/** Window corners in the room, top-left, top-right, bottom-right, bottom-left as the viewer sees them. */
export function wallWindowCorners(cfg: KitchenConfig, w: WallSurfaceSpec, centre: number): Quad<Vec3> {
  const half = wallWindowSize(w).widthM / 2
  const [a, b] = w.wall === 'left' ? [centre + half, centre - half] : [centre - half, centre + half]
  const lift = wallNormal(w.wall)
  const at = (along: number, z: number) => {
    const p = wallPoint(cfg, w, along, z)
    return v3(p.x + lift.x * 0.002, p.y + lift.y * 0.002, p.z)
  }
  return [at(a, w.top), at(b, w.top), at(b, w.bottom), at(a, w.bottom)]
}

/** Band corners in the same order, for drawing its outline. */
export function wallBandCorners(cfg: KitchenConfig, w: WallSurfaceSpec): Quad<Vec3> {
  return wallWindowCorners(cfg, { ...w, aspect: 1e6 }, w.offset + w.width / 2)
}

/**
 * The window's corners in projector pixels, from the band's saved corners:
 * the band is one plane, so its mapping places any sub-rectangle exactly.
 */
export function wallWindowRasterQuad(w: WallSurfaceSpec, bandCorners: Quad<Pixel>, centre: number): Quad<Pixel> | null {
  const H = rasterQuadHomography(bandCorners)
  if (!H) return null
  const half = wallWindowSize(w).widthM / 2
  const u = [bandU(w, centre - half), bandU(w, centre + half)].sort((x, y) => x - y)
  const out = [[u[0], 0], [u[1], 0], [u[1], 1], [u[0], 1]].map(([x, y]) => applyHomography(H, { x, y }))
  return out.every(Boolean) ? out.map((p) => ({ u: p!.x, v: p!.y })) as Quad<Pixel> : null
}

/**
 * Stretch of the band (along the wall) that the fixed projector covers from
 * bottom to top, sampled every centimetre; null if it covers none of it.
 */
export function wallReach(cfg: KitchenConfig, w: WallSurfaceSpec = cfg.wallSurface!): [number, number] | null {
  const aim = fixedProjectorAim(cfg.projector)
  const pose = projectorPose(cfg.projector, aim.panDeg, aim.tiltDeg)
  const { width, height } = cfg.projector.resolution
  const inside = (p: Pixel | null) => !!p && p.u >= 0 && p.v >= 0 && p.u <= width && p.v <= height
  let lo = Infinity
  let hi = -Infinity
  for (let along = w.offset; along <= w.offset + w.width + 1e-9; along += 0.01) {
    const ok = [w.bottom, w.top].every((z) => inside(worldToProjectorPixel(cfg.projector, pose, wallPoint(cfg, w, along, z))))
    if (!ok) continue
    lo = Math.min(lo, along)
    hi = Math.max(hi, along)
  }
  return lo <= hi ? [lo, hi] : null
}

/** The whole length of the wall, for "fit to reach". */
export function fullWallBand(cfg: KitchenConfig, w: WallSurfaceSpec): WallSurfaceSpec {
  return { ...w, offset: 0, width: w.wall === 'back' ? cfg.room.width : cfg.room.depth }
}
