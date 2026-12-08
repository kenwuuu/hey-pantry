import type { Vec2, Vec3 } from '../contracts/geometry'

export const v2 = (x: number, y: number): Vec2 => ({ x, y })
export const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z })

export const add3 = (a: Vec3, b: Vec3): Vec3 => v3(a.x + b.x, a.y + b.y, a.z + b.z)
export const sub3 = (a: Vec3, b: Vec3): Vec3 => v3(a.x - b.x, a.y - b.y, a.z - b.z)
export const scale3 = (a: Vec3, s: number): Vec3 => v3(a.x * s, a.y * s, a.z * s)
export const dot3 = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
/** Plain numeric cross product. The kitchen frame is left-handed — see contracts/geometry.ts. */
export const cross3 = (a: Vec3, b: Vec3): Vec3 =>
  v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
export const len3 = (a: Vec3) => Math.hypot(a.x, a.y, a.z)
export const norm3 = (a: Vec3): Vec3 => {
  const l = len3(a)
  return l < 1e-12 ? v3(0, 0, 0) : scale3(a, 1 / l)
}
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 =>
  v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t)

export const add2 = (a: Vec2, b: Vec2): Vec2 => v2(a.x + b.x, a.y + b.y)
export const sub2 = (a: Vec2, b: Vec2): Vec2 => v2(a.x - b.x, a.y - b.y)
export const scale2 = (a: Vec2, s: number): Vec2 => v2(a.x * s, a.y * s)
export const dot2 = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y
export const len2 = (a: Vec2) => Math.hypot(a.x, a.y)
export const dist2 = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
export const norm2 = (a: Vec2): Vec2 => {
  const l = len2(a)
  return l < 1e-12 ? v2(0, 0) : scale2(a, 1 / l)
}
export const xy = (a: Vec3): Vec2 => v2(a.x, a.y)

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
export const deg = (rad: number) => (rad * 180) / Math.PI
export const rad = (d: number) => (d * Math.PI) / 180

/** Closest point on segment ab to p. */
export function closestOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = sub2(b, a)
  const l2 = dot2(ab, ab)
  if (l2 < 1e-12) return a
  const t = clamp(dot2(sub2(p, a), ab) / l2, 0, 1)
  return add2(a, scale2(ab, t))
}

/** Ray/plane intersection. Returns null when parallel or behind the origin. */
export function rayPlane(origin: Vec3, dir: Vec3, planePoint: Vec3, normal: Vec3): Vec3 | null {
  const denom = dot3(dir, normal)
  if (Math.abs(denom) < 1e-9) return null
  const t = dot3(sub3(planePoint, origin), normal) / denom
  if (t <= 0) return null
  return add3(origin, scale3(dir, t))
}
