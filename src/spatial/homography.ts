import type { Mat3, Pixel, Quad, Vec2 } from '../contracts/geometry'

/**
 * Planar homography estimation (normalised DLT) and application.
 * The same routine serves camera image → floor and texture → projector raster.
 */

type P = { x: number; y: number }

function normaliser(pts: P[]): { T: Mat3; apply: (p: P) => P } {
  const n = pts.length
  const mx = pts.reduce((s, p) => s + p.x, 0) / n
  const my = pts.reduce((s, p) => s + p.y, 0) / n
  const md = pts.reduce((s, p) => s + Math.hypot(p.x - mx, p.y - my), 0) / n || 1
  const s = Math.SQRT2 / md
  return { T: [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1], apply: (p) => ({ x: s * (p.x - mx), y: s * (p.y - my) }) }
}

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const o = new Array(9).fill(0)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]
  return o as Mat3
}

export function invert3(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-14) return null
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d]
  return inv.map((x) => x / det) as Mat3
}

/** Solves A x = b by Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r
    if (Math.abs(M[piv][col]) < 1e-12) return null
    ;[M[col], M[piv]] = [M[piv], M[col]]
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const f = M[r][col] / M[col][col]
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c]
    }
  }
  return M.map((row, i) => row[n] / M[i][i])
}

/**
 * Least-squares homography mapping src → dst from ≥4 correspondences, with
 * h33 fixed to 1 and Hartley normalisation for conditioning.
 */
export function estimateHomography(src: P[], dst: P[]): Mat3 | null {
  if (src.length < 4 || src.length !== dst.length) return null
  const ns = normaliser(src)
  const nd = normaliser(dst)
  const rows: number[][] = []
  const rhs: number[] = []
  src.forEach((sp, i) => {
    const s = ns.apply(sp)
    const d = nd.apply(dst[i])
    rows.push([s.x, s.y, 1, 0, 0, 0, -d.x * s.x, -d.x * s.y])
    rhs.push(d.x)
    rows.push([0, 0, 0, s.x, s.y, 1, -d.y * s.x, -d.y * s.y])
    rhs.push(d.y)
  })
  // normal equations (8x8)
  const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0))
  const Atb = new Array(8).fill(0)
  rows.forEach((r, k) => {
    for (let i = 0; i < 8; i++) {
      Atb[i] += r[i] * rhs[k]
      for (let j = 0; j < 8; j++) AtA[i][j] += r[i] * r[j]
    }
  })
  const h = solve(AtA, Atb)
  if (!h) return null
  const Hn: Mat3 = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1]
  const TdInv = invert3(nd.T)
  if (!TdInv) return null
  const H = mul3(mul3(TdInv, Hn), ns.T)
  const s = H[8]
  return H.map((x) => x / s) as Mat3
}

export function applyHomography(H: Mat3, p: P): P | null {
  const w = H[6] * p.x + H[7] * p.y + H[8]
  if (Math.abs(w) < 1e-12) return null
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w }
}

export function rasterQuadHomography(corners: Quad<Pixel>): Mat3 | null {
  return estimateHomography(
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }],
    corners.map(({ u, v }) => ({ x: u, y: v })),
  )
}

export const pixelToFloor = (H: Mat3, px: Pixel): Vec2 | null => applyHomography(H, { x: px.u, y: px.v })

export function floorToPixel(Hinv: Mat3, p: Vec2): Pixel | null {
  const r = applyHomography(Hinv, p)
  return r ? { u: r.x, v: r.y } : null
}

/** RMS reprojection error in destination units. */
export function reprojectionRms(H: Mat3, src: P[], dst: P[]): number {
  if (!src.length) return 0
  let s = 0
  src.forEach((p, i) => {
    const q = applyHomography(H, p)
    s += q ? (q.x - dst[i].x) ** 2 + (q.y - dst[i].y) ** 2 : 1e6
  })
  return Math.sqrt(s / src.length)
}
