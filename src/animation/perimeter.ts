import type { Vec2, Vec3 } from '../contracts/geometry'
import { dot3, len3, lerp3, scale3, sub3 } from '../spatial/vec'
import { SURFACE_JOIN_TOLERANCE_M as EPS, type AnimationSurface } from './surfaces'

const UV = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]

interface Edge {
  surfaceId: string
  a: Vec3
  b: Vec3
  uvA: Vec2
  uvB: Vec2
}

export interface PerimeterSegment extends Edge {
  /** Metres along the combined path. Gaps between contours add no distance. */
  start: number
  length: number
}

/** Find the part of an edge covered by an oppositely directed edge on a neighbour. */
function sharedInterval(edge: Edge, other: Edge, length: number): [number, number] | null {
  if (edge.surfaceId === other.surfaceId) return null
  const axis = scale3(sub3(edge.b, edge.a), 1 / length)
  const a = sub3(other.a, edge.a)
  const b = sub3(other.b, edge.a)
  const end = dot3(a, axis)
  const start = dot3(b, axis)
  if (start >= end || len3(sub3(a, scale3(axis, end))) > EPS || len3(sub3(b, scale3(axis, start))) > EPS) return null
  const lo = Math.max(0, start / length)
  const hi = Math.min(1, end / length)
  return hi - lo > EPS / length ? [lo, hi] : null
}

const lerpUv = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

export function surfacePerimeter(surfaces: readonly AnimationSurface[]): { segments: PerimeterSegment[]; length: number } {
  const edges = surfaces.flatMap(({ id, corners }) => corners.map((a, i): Edge => {
    const next = (i + 1) % corners.length
    return { surfaceId: id, a, b: corners[next], uvA: UV[i], uvB: UV[next] }
  }))
  const remaining: Edge[] = []
  for (const edge of edges) {
    const length = len3(sub3(edge.b, edge.a))
    if (length <= EPS) continue
    const shared = edges.flatMap((other) => {
      const interval = sharedInterval(edge, other, length)
      return interval ? [interval] : []
    }).sort(([a], [b]) => a - b)
    let cursor = 0
    for (const [start, end] of [...shared, [1, 1]]) {
      if ((start - cursor) * length > EPS) {
        remaining.push({
          surfaceId: edge.surfaceId,
          a: lerp3(edge.a, edge.b, cursor), b: lerp3(edge.a, edge.b, start),
          uvA: lerpUv(edge.uvA, edge.uvB, cursor), uvB: lerpUv(edge.uvA, edge.uvB, start),
        })
      }
      cursor = Math.max(cursor, end)
    }
  }

  const segments: PerimeterSegment[] = []
  let start = 0
  while (remaining.length) {
    const previous = segments.at(-1)
    const next = previous ? remaining.findIndex(({ a }) => len3(sub3(previous.b, a)) <= EPS) : 0
    const [edge] = remaining.splice(Math.max(0, next), 1)
    const length = len3(sub3(edge.b, edge.a))
    segments.push({ ...edge, start, length })
    start += length
  }
  return { segments, length: start }
}
