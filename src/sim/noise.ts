/**
 * Deterministic noise sources. Simulated telemetry is driven by smooth,
 * seeded noise so values drift the way physical signals do, rather than
 * jumping independently every frame.
 */

function hash(n: number): number {
  let x = Math.imul(n | 0, 0x27d4eb2d) ^ 0x165667b1
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

/** Smooth value noise in [−1, 1]; `t` in arbitrary units, one lattice cell per unit. */
export function smoothNoise(seed: number, t: number): number {
  const i = Math.floor(t)
  const f = t - i
  const a = hash(i * 7919 + seed * 104729) * 2 - 1
  const b = hash((i + 1) * 7919 + seed * 104729) * 2 - 1
  const s = f * f * (3 - 2 * f)
  return a + (b - a) * s
}

/** Sum of two octaves, a little rougher than smoothNoise. */
export function fbm(seed: number, t: number): number {
  return smoothNoise(seed, t) * 0.7 + smoothNoise(seed + 31, t * 3.1) * 0.3
}

/** Seeded PRNG (mulberry32) for discrete choices such as wander targets. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
