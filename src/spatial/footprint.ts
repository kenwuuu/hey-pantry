import type { Box3, Vec2, Vec3 } from '../contracts/geometry'
import { dot2, norm2, v2 } from './vec'

export interface FootprintEdge {
  normal: Vec2
  limit: number
}

/** Outward-facing half planes of a counterclockwise convex polygon. */
export function footprintEdges(points: Vec2[]): FootprintEdge[] {
  return points.map((a, i) => {
    const b = points[(i + 1) % points.length]
    const normal = norm2(v2(b.y - a.y, a.x - b.x))
    return { normal, limit: dot2(normal, a) }
  })
}

/** True when the interiors overlap by more than the tolerance along every separating axis. */
export function footprintsOverlap(a: Vec2[], b: Vec2[], tolerance: number): boolean {
  return [...footprintEdges(a), ...footprintEdges(b)].every(({ normal }) => {
    const pa = a.map((p) => dot2(p, normal))
    const pb = b.map((p) => dot2(p, normal))
    return Math.min(...pa) < Math.max(...pb) - tolerance && Math.min(...pb) < Math.max(...pa) - tolerance
  })
}

/** Clip a sightline against a convex vertical prism, with a tolerance for grazing edges. */
export function segmentHitsPrism(a: Vec3, b: Vec3, edges: FootprintEdge[], box: Box3, tolerance: number): boolean {
  let start = 1e-4
  let end = 1 - 1e-4
  const dz = b.z - a.z
  if (Math.abs(dz) < 1e-12) {
    if (a.z <= box.min.z || a.z >= box.max.z) return false
  } else {
    const z0 = (box.min.z - a.z) / dz
    const z1 = (box.max.z - a.z) / dz
    start = Math.max(start, Math.min(z0, z1))
    end = Math.min(end, Math.max(z0, z1))
  }
  for (const { normal, limit } of edges) {
    const from = dot2(a, normal)
    const slope = dot2(b, normal) - from
    const room = limit - tolerance - from
    if (Math.abs(slope) < 1e-12) {
      if (room <= 0) return false
    } else if (slope > 0) end = Math.min(end, room / slope)
    else start = Math.max(start, room / slope)
    if (start >= end) return false
  }
  return start < end
}
