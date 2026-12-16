import type { Mat3, Pixel, Quad, Vec2 } from '../../contracts/geometry'
import { applyHomography, invert3 } from '../../spatial/homography'
import { v2 } from '../../spatial/vec'

/** Affine-maps triangle (s0,s1,s2) of `img` onto (d0,d1,d2). */
function drawTriangle(ctx: CanvasRenderingContext2D, img: CanvasImageSource, s: Vec2[], d: Vec2[]) {
  const [d0, d1, d2] = d
  // M · S = D  →  M = D · S⁻¹, with S the source points as homogeneous columns
  const Si = invert3([s[0].x, s[1].x, s[2].x, s[0].y, s[1].y, s[2].y, 1, 1, 1])
  if (!Si) return
  const m = (r0: number, r1: number, r2: number, col: number) => r0 * Si[col] + r1 * Si[3 + col] + r2 * Si[6 + col]
  const a = m(d0.x, d1.x, d2.x, 0)
  const c = m(d0.x, d1.x, d2.x, 1)
  const e = m(d0.x, d1.x, d2.x, 2)
  const b = m(d0.y, d1.y, d2.y, 0)
  const dd = m(d0.y, d1.y, d2.y, 1)
  const f = m(d0.y, d1.y, d2.y, 2)
  ctx.save()
  // expand the clip by a hair so adjacent triangles don't leave seams
  const cx = (d0.x + d1.x + d2.x) / 3
  const cy = (d0.y + d1.y + d2.y) / 3
  ctx.beginPath()
  for (const [i, p] of [d0, d1, d2].entries()) {
    const x = p.x + (p.x - cx) * 0.02
    const y = p.y + (p.y - cy) * 0.02
    if (i) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
  }
  ctx.closePath()
  ctx.clip()
  ctx.transform(a, b, c, dd, e, f)
  ctx.drawImage(img, 0, 0)
  ctx.restore()
}

/** Draws `img` through a unit-square → destination homography by piecewise-affine subdivision. */
export function drawHomographyWarp(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, H: Mat3, N = 14) {
  const iw = img.width
  const ih = img.height
  const P = (u: number, v: number) => {
    const p = applyHomography(H, { x: u, y: v })
    return p ? v2(p.x, p.y) : v2(0, 0)
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const u0 = i / N
      const u1 = (i + 1) / N
      const w0 = j / N
      const w1 = (j + 1) / N
      const s = [v2(u0 * iw, w0 * ih), v2(u1 * iw, w0 * ih), v2(u1 * iw, w1 * ih), v2(u0 * iw, w1 * ih)]
      const d = [P(u0, w0), P(u1, w0), P(u1, w1), P(u0, w1)]
      drawTriangle(ctx, img, [s[0], s[1], s[2]], [d[0], d[1], d[2]])
      drawTriangle(ctx, img, [s[0], s[2], s[3]], [d[0], d[2], d[3]])
    }
  }
}

export function drawMappedCanvas(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, H: Mat3, corners: Quad<Pixel>, subdivisions?: number) {
  ctx.save()
  ctx.beginPath()
  corners.forEach(({ u, v }, i) => i ? ctx.lineTo(u, v) : ctx.moveTo(u, v))
  ctx.closePath()
  ctx.clip()
  drawHomographyWarp(ctx, img, H, subdivisions)
  ctx.restore()
}
