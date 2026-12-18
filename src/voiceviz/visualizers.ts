import { BANDS, noise1, type AudioFrame } from './audio'

/** Draws one frame. Canvas is already scaled for devicePixelRatio; w/h are CSS px. */
export type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number, f: AudioFrame) => void

export interface DrawOptions {
  /**
   * Leave the background transparent instead of painting the dashboard colour.
   * Use it on the projector, where any background shows as light on the door.
   */
  transparent?: boolean
}

export interface Visualizer {
  id: string
  name: string
  kind: 'circular' | 'linear' | 'organic'
  style: 'solid' | 'gradient'
  blurb: string
  create: (o?: DrawOptions) => Draw
}

// ---------- colour ----------

type RGB = [number, number, number]
const BG: RGB = [8, 17, 27]
/** User = cyan → teal. Assistant = violet → rose/amber. Idle = slate. */
const USER_A: RGB = [86, 193, 255]
const USER_B: RGB = [52, 224, 196]
const ASSIST_A: RGB = [167, 139, 250]
const ASSIST_B: RGB = [251, 146, 60]
const IDLE: RGB = [116, 137, 161]

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const mixRGB = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const css = (c: RGB, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`

/** Colour along the palette: `k` 0 = primary, 1 = secondary, blended by speaker and liveliness. */
function tone(f: AudioFrame, k = 0): RGB {
  const live = mixRGB(mixRGB(USER_A, USER_B, k), mixRGB(ASSIST_A, ASSIST_B, k), f.mix)
  return mixRGB(IDLE, live, 0.35 + 0.65 * Math.min(1, f.activity * 1.4))
}

/** Sample the spectrum at a fractional position 0–1 with linear interpolation. */
function sample(bins: Float32Array, x: number): number {
  const p = Math.min(BANDS - 1.001, Math.max(0, x * (BANDS - 1)))
  const i = Math.floor(p)
  return lerp(bins[i], bins[i + 1], p - i)
}

function clear(ctx: CanvasRenderingContext2D, w: number, h: number, o: DrawOptions) {
  ctx.globalCompositeOperation = 'source-over'
  if (o.transparent) {
    ctx.clearRect(0, 0, w, h)
    return
  }
  ctx.fillStyle = css(BG)
  ctx.fillRect(0, 0, w, h)
}

/** Closed smooth curve through points (quadratic through midpoints). */
function smoothClosed(ctx: CanvasRenderingContext2D, pts: [number, number][]) {
  const n = pts.length
  ctx.beginPath()
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const m0 = mid(pts[n - 1], pts[0])
  ctx.moveTo(m0[0], m0[1])
  for (let i = 0; i < n; i++) {
    const m = mid(pts[i], pts[(i + 1) % n])
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1])
  }
  ctx.closePath()
}

// ---------- 1. Circular, solid: radial bar halo ----------

const haloRing = (o: DrawOptions = {}): Draw => {
  const N = 72
  const peaks = new Float32Array(N)
  let spin = 0
  return (ctx, w, h, f) => {
    clear(ctx, w, h, o)
    const cx = w / 2
    const cy = h / 2
    const R = Math.min(w, h) * 0.24 * (1 + f.beat * 0.05)
    spin += f.dt * (0.05 + f.level * 0.4)
    const c = tone(f)
    const breathe = 0.04 + 0.03 * Math.sin(f.t * 1.6)

    // Inner rings.
    ctx.lineWidth = 1
    ctx.strokeStyle = css(c, 0.18 + f.beat * 0.35)
    ctx.beginPath()
    ctx.arc(cx, cy, R * 0.86, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = css(c, 0.08)
    ctx.beginPath()
    ctx.arc(cx, cy, R * 0.62 * (1 + f.beat * 0.12), 0, Math.PI * 2)
    ctx.stroke()

    ctx.lineCap = 'round'
    ctx.lineWidth = Math.max(2, (Math.PI * 2 * R) / N * 0.45)
    ctx.strokeStyle = css(c, 0.95)
    for (let i = 0; i < N; i++) {
      // Mirror the spectrum so lows sit at the top and bottom, symmetric left/right.
      const x = i < N / 2 ? i / (N / 2) : (N - i) / (N / 2)
      const v = Math.max(breathe, sample(f.bins, x * 0.85))
      peaks[i] = Math.max(peaks[i] - f.dt * 0.35, v)
      const a = (i / N) * Math.PI * 2 - Math.PI / 2 + spin
      const len = 4 + v * R * 0.85
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      ctx.beginPath()
      ctx.moveTo(cx + ca * R, cy + sa * R)
      ctx.lineTo(cx + ca * (R + len), cy + sa * (R + len))
      ctx.stroke()
      // Peak-hold dot.
      const pr = R + 8 + peaks[i] * R * 0.85
      ctx.fillStyle = css(c, 0.5)
      ctx.fillRect(cx + ca * pr - 1, cy + sa * pr - 1, 2, 2)
    }

    // Core dot pulses with the beat.
    ctx.fillStyle = css(c, 0.85)
    ctx.beginPath()
    ctx.arc(cx, cy, 3 + f.beat * 6 + f.level * 6, 0, Math.PI * 2)
    ctx.fill()
  }
}

// ---------- 2. Circular, gradient: layered aurora orb ----------

const auroraOrb = (o: DrawOptions = {}): Draw => {
  const N = 90
  let rot = 0
  const hist: Float32Array[] = Array.from({ length: 3 }, () => new Float32Array(BANDS))
  return (ctx, w, h, f) => {
    clear(ctx, w, h, o)
    const cx = w / 2
    const cy = h / 2
    const R = Math.min(w, h) * 0.22
    rot += f.dt * (0.15 + f.level * 0.8)
    // Each layer lags the spectrum a little more, so the orb ripples outward.
    hist[2].set(hist[1].map((v, i) => lerp(v, hist[0][i], 0.15)))
    hist[1].set(hist[1].map((v, i) => lerp(v, hist[0][i], 0.3)))
    hist[0].set(f.bins)

    // Ambient glow.
    const glowR = R * (2.1 + f.beat * 0.4)
    const glow = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, glowR)
    glow.addColorStop(0, css(tone(f, 0), 0.22 + f.level * 0.25))
    glow.addColorStop(1, css(tone(f, 1), 0))
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, w, h)

    ctx.globalCompositeOperation = 'lighter'
    for (let layer = 2; layer >= 0; layer--) {
      const bins = hist[layer]
      const pts: [number, number][] = []
      const phase = rot * (layer % 2 ? -1 : 1) + layer * 2.1
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2
        const x = (Math.sin(a * (layer + 1) + phase) + 1) / 2
        const v = sample(bins, x * 0.9)
        const wob = noise1(i * 0.15 + f.t * 0.6 + layer * 10) * 0.05
        const r = R * (0.92 + layer * 0.1) * (1 + v * 0.55 + wob + f.beat * 0.08 + 0.02 * Math.sin(f.t * 1.5 + layer))
        pts.push([cx + Math.cos(a + phase * 0.2) * r, cy + Math.sin(a + phase * 0.2) * r])
      }
      const fill = ctx.createRadialGradient(cx, cy - R * 0.3, R * 0.1, cx, cy, R * 1.7)
      fill.addColorStop(0, css(tone(f, layer / 2), 0.22))
      fill.addColorStop(0.6, css(tone(f, 1 - layer / 2), 0.12))
      fill.addColorStop(1, css(tone(f, 1), 0))
      smoothClosed(ctx, pts)
      ctx.fillStyle = fill
      ctx.fill()
      const stroke = ctx.createConicGradient(rot + layer, cx, cy)
      stroke.addColorStop(0, css(tone(f, 0), 0.9))
      stroke.addColorStop(0.33, css(tone(f, 1), 0.7))
      stroke.addColorStop(0.66, css(mixRGB(tone(f, 0), [255, 255, 255], 0.4), 0.8))
      stroke.addColorStop(1, css(tone(f, 0), 0.9))
      ctx.strokeStyle = stroke
      ctx.lineWidth = 1.4 + (2 - layer) * 0.6
      ctx.stroke()
    }

    // Hot core.
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.55)
    core.addColorStop(0, css(mixRGB(tone(f, 0), [255, 255, 255], 0.5), 0.25 + f.beat * 0.35))
    core.addColorStop(0.4, css(tone(f, 0), 0.15 + f.level * 0.25))
    core.addColorStop(1, css(tone(f, 1), 0))
    ctx.fillStyle = core
    ctx.beginPath()
    ctx.arc(cx, cy, R * 0.55, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalCompositeOperation = 'source-over'
  }
}

// ---------- 3. Linear, solid: segmented LED EQ ----------

const segmentEq = (o: DrawOptions = {}): Draw => {
  const COLS = 28
  const SEGS = 16
  const peaks = new Float32Array(COLS)
  const peakHold = new Float32Array(COLS)
  return (ctx, w, h, f) => {
    clear(ctx, w, h, o)
    const padX = w * 0.08
    const top = h * 0.14
    const bottom = h * 0.84
    const colW = (w - padX * 2) / COLS
    const segH = (bottom - top) / SEGS
    const c = tone(f)
    const hot = tone(f, 1)
    for (let i = 0; i < COLS; i++) {
      const idle = 0.03 + 0.03 * (Math.sin(f.t * 2 + i * 0.5) + 1) / 2
      const v = Math.max(idle, sample(f.bins, i / (COLS - 1)))
      const lit = Math.round(v * SEGS)
      if (v >= peaks[i]) {
        peaks[i] = v
        peakHold[i] = 0.35
      } else if ((peakHold[i] -= f.dt) < 0) peaks[i] = Math.max(0, peaks[i] - f.dt * 0.6)
      const x = padX + i * colW + colW * 0.14
      const bw = colW * 0.72
      for (let s = 0; s < SEGS; s++) {
        const y = bottom - (s + 1) * segH + segH * 0.18
        const on = s < lit
        ctx.fillStyle = on ? css(s >= SEGS - 3 ? hot : c, 0.95) : css(c, 0.07)
        ctx.fillRect(x, y, bw, segH * 0.64)
      }
      const py = bottom - Math.min(SEGS, Math.ceil(peaks[i] * SEGS)) * segH - 3
      ctx.fillStyle = css(hot, 0.9)
      ctx.fillRect(x, py, bw, 2)
    }
    // Baseline with a heartbeat tick.
    ctx.fillStyle = css(c, 0.3 + f.beat * 0.5)
    ctx.fillRect(padX, bottom + 6, (w - padX * 2), 1 + f.beat * 2)
  }
}

// ---------- 4. Linear, gradient: mirrored ribbon EQ + scope ----------

const ribbonEq = (o: DrawOptions = {}): Draw => {
  const LAYERS = 4
  const hist: Float32Array[] = Array.from({ length: LAYERS }, () => new Float32Array(BANDS))
  return (ctx, w, h, f) => {
    clear(ctx, w, h, o)
    const mid = h / 2
    const amp = h * 0.42
    for (let l = LAYERS - 1; l > 0; l--) hist[l].set(hist[l].map((v, i) => lerp(v, hist[l - 1][i], 0.22)))
    hist[0].set(f.bins)

    const across = ctx.createLinearGradient(0, 0, w, 0)
    across.addColorStop(0, css(tone(f, 0), 1))
    across.addColorStop(0.5, css(tone(f, 1), 1))
    across.addColorStop(1, css(mixRGB(tone(f, 0), ASSIST_A, 0.5), 1))

    ctx.globalCompositeOperation = 'lighter'
    for (let l = LAYERS - 1; l >= 0; l--) {
      const bins = hist[l]
      const steps = 64
      const ys: number[] = []
      for (let i = 0; i <= steps; i++) {
        const x = i / steps
        // Taper the ends so the ribbon closes like a lens.
        const taper = Math.sin(x * Math.PI)
        const breathe = 0.03 + 0.025 * Math.sin(f.t * 2.2 + x * 6)
        ys.push((Math.max(breathe, sample(bins, x)) * (1 - l * 0.12) + f.beat * 0.04) * taper * amp)
      }
      ctx.beginPath()
      ctx.moveTo(0, mid)
      for (let i = 0; i <= steps; i++) ctx.lineTo((i / steps) * w, mid - ys[i])
      for (let i = steps; i >= 0; i--) ctx.lineTo((i / steps) * w, mid + ys[i])
      ctx.closePath()
      const vert = ctx.createLinearGradient(0, mid - amp, 0, mid + amp)
      vert.addColorStop(0, css(tone(f, 1), 0))
      vert.addColorStop(0.5, css(tone(f, l / LAYERS), 0.35 - l * 0.06))
      vert.addColorStop(1, css(tone(f, 1), 0))
      ctx.fillStyle = vert
      ctx.fill()
      ctx.strokeStyle = across
      ctx.globalAlpha = l === 0 ? 0.9 : 0.25
      ctx.lineWidth = l === 0 ? 1.5 : 1
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    // Oscilloscope trace through the middle, gradient-stroked and glowing.
    ctx.beginPath()
    for (let i = 0; i < f.wave.length; i++) {
      const x = (i / (f.wave.length - 1)) * w
      const taper = Math.sin((i / (f.wave.length - 1)) * Math.PI)
      const y = mid + f.wave[i] * amp * 0.45 * taper
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
    ctx.strokeStyle = across
    ctx.lineWidth = 2
    ctx.shadowColor = css(tone(f, 0), 0.9)
    ctx.shadowBlur = 8 + f.beat * 16
    ctx.stroke()
    ctx.shadowBlur = 0
    ctx.globalCompositeOperation = 'source-over'
  }
}

// ---------- 5. Organic, solid: neural mesh with travelling impulses ----------

interface Node { hx: number; hy: number; x: number; y: number; vx: number; vy: number; glow: number; edges: number[] }
interface Impulse { a: number; b: number; p: number; speed: number; depth: number }

const neuralMesh = (o: DrawOptions = {}): Draw => {
  const COUNT = 64
  const nodes: Node[] = []
  const impulses: Impulse[] = []
  // Home positions on a jittered ellipse-filling spiral, unit space -1–1.
  for (let i = 0; i < COUNT; i++) {
    const r = Math.sqrt((i + 0.5) / COUNT) * 0.95
    const a = i * 2.39996 + (Math.random() - 0.5) * 0.4
    nodes.push({ hx: Math.cos(a) * r, hy: Math.sin(a) * r, x: 0, y: 0, vx: 0, vy: 0, glow: 0, edges: [] })
  }
  for (let i = 0; i < COUNT; i++) {
    const near = nodes
      .map((n, j) => ({ j, d: Math.hypot(n.hx - nodes[i].hx, n.hy - nodes[i].hy) }))
      .filter((e) => e.j !== i)
      .sort((p, q) => p.d - q.d)
      .slice(0, 3)
    for (const { j } of near) {
      if (!nodes[i].edges.includes(j)) nodes[i].edges.push(j)
      if (!nodes[j].edges.includes(i)) nodes[j].edges.push(i)
    }
  }
  for (const n of nodes) {
    n.x = n.hx
    n.y = n.hy
  }
  let lastBeat = 0
  const fire = (from: number, depth: number, speed: number) => {
    nodes[from].glow = 1
    for (const to of nodes[from].edges) if (Math.random() < 0.7) impulses.push({ a: from, b: to, p: 0, speed, depth })
  }

  return (ctx, w, h, f) => {
    clear(ctx, w, h, o)
    const sx = w * 0.44
    const sy = h * 0.42
    const cx = w / 2
    const cy = h / 2
    const scale = 1 + f.beat * 0.035
    const c = tone(f)
    const hot = tone(f, 1)

    // Fire on each new beat; louder sound seeds more origins and travels faster.
    if (f.beat > lastBeat + 0.15) {
      const origins = 1 + Math.round(f.level * 4)
      for (let k = 0; k < origins; k++) fire((Math.random() * COUNT) | 0, f.level > 0.1 ? 3 : 1, 1.6 + f.level * 3)
    }
    lastBeat = f.beat
    if (Math.random() < f.level * 0.5) fire((Math.random() * COUNT) | 0, 2, 2 + f.level * 3)

    // Drift: noise force toward a moving target, spring to home.
    for (let i = 0; i < COUNT; i++) {
      const n = nodes[i]
      const jitter = 0.02 + f.level * 0.05
      const tx = n.hx + noise1(f.t * 0.4 + i * 3.1) * jitter
      const ty = n.hy + noise1(f.t * 0.4 + i * 7.7 + 50) * jitter
      n.vx += (tx - n.x) * 8 * f.dt
      n.vy += (ty - n.y) * 8 * f.dt
      n.vx *= 0.88
      n.vy *= 0.88
      n.x += n.vx
      n.y += n.vy
      n.glow *= Math.exp(-f.dt * 3)
    }
    const P = (n: Node): [number, number] => [cx + n.x * sx * scale, cy + n.y * sy * scale]

    // Edges.
    ctx.lineWidth = 1
    ctx.strokeStyle = css(c, 0.1 + f.activity * 0.12 + f.beat * 0.1)
    ctx.beginPath()
    for (let i = 0; i < COUNT; i++) {
      for (const j of nodes[i].edges) {
        if (j < i) continue
        const [x1, y1] = P(nodes[i])
        const [x2, y2] = P(nodes[j])
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
      }
    }
    ctx.stroke()

    // Impulses travel along edges and re-fire on arrival.
    ctx.strokeStyle = css(hot, 0.95)
    ctx.lineWidth = 1.6
    for (let k = impulses.length - 1; k >= 0; k--) {
      const im = impulses[k]
      im.p += im.speed * f.dt
      const [x1, y1] = P(nodes[im.a])
      const [x2, y2] = P(nodes[im.b])
      const p0 = Math.max(0, im.p - 0.35)
      const p1 = Math.min(1, im.p)
      ctx.beginPath()
      ctx.moveTo(lerp(x1, x2, p0), lerp(y1, y2, p0))
      ctx.lineTo(lerp(x1, x2, p1), lerp(y1, y2, p1))
      ctx.stroke()
      if (im.p >= 1) {
        impulses.splice(k, 1)
        nodes[im.b].glow = 1
        if (im.depth > 1 && impulses.length < 260) {
          for (const to of nodes[im.b].edges) if (to !== im.a && Math.random() < 0.45) impulses.push({ a: im.b, b: to, p: 0, speed: im.speed, depth: im.depth - 1 })
        }
      }
    }

    // Nodes.
    for (const n of nodes) {
      const [x, y] = P(n)
      const r = 1.6 + n.glow * 3.2
      if (n.glow > 0.05) {
        ctx.fillStyle = css(hot, n.glow * 0.25)
        ctx.beginPath()
        ctx.arc(x, y, r * 3, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = css(n.glow > 0.3 ? hot : c, 0.55 + n.glow * 0.45)
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

// ---------- 6. Organic, gradient: synapse swarm with a beating core ----------

interface Mote { a: number; r: number; z: number; speed: number; hub: boolean; x: number; y: number }

const synapseSwarm = (o: DrawOptions = {}): Draw => {
  const COUNT = 240
  const motes: Mote[] = Array.from({ length: COUNT }, (_, i) => ({
    a: Math.random() * Math.PI * 2,
    r: 0.35 + Math.random() * 0.65,
    z: Math.random(),
    speed: 0.15 + Math.random() * 0.35,
    hub: i < 42,
    x: 0,
    y: 0,
  }))
  return (ctx, w, h, f) => {
    clear(ctx, w, h, o)
    const cx = w / 2
    const cy = h / 2
    const R = Math.min(w, h) * 0.42
    const push = 1 + f.low * 0.25 + f.beat * 0.12

    // Beating core.
    const coreR = R * (0.16 + f.beat * 0.1 + f.level * 0.08)
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.6)
    core.addColorStop(0, css(mixRGB(tone(f, 0), [255, 255, 255], 0.55), 0.35 + f.beat * 0.4))
    core.addColorStop(0.25, css(tone(f, 0), 0.5))
    core.addColorStop(0.6, css(tone(f, 1), 0.15))
    core.addColorStop(1, css(tone(f, 1), 0))
    ctx.globalCompositeOperation = 'lighter'
    ctx.fillStyle = core
    ctx.beginPath()
    ctx.arc(cx, cy, coreR * 2.6, 0, Math.PI * 2)
    ctx.fill()

    for (let i = 0; i < COUNT; i++) {
      const m = motes[i]
      const band = f.bins[i % BANDS]
      const dir = m.z > 0.5 ? 1 : -0.7
      m.a += f.dt * m.speed * (0.4 + f.level * 2.6) * dir
      const swirl = noise1(m.a * 2 + f.t * 0.5 + i) * 0.08
      const rr = R * (m.r + swirl + band * 0.28 * m.r) * push
      m.x = cx + Math.cos(m.a) * rr
      m.y = cy + Math.sin(m.a) * rr * (0.72 + m.z * 0.28)
      const k = (Math.sin(m.a) + 1) / 2
      const col = mixRGB(tone(f, 0), tone(f, 1), k)
      const size = 0.7 + m.z * 1.4 + band * 2.2
      const alpha = 0.35 + band * 0.6 + f.beat * 0.2
      // Comet tail back along the orbit; it lengthens as the swarm speeds up.
      const ta = m.a - dir * m.speed * (0.25 + f.level * 1.4)
      const tx = cx + Math.cos(ta) * rr
      const ty = cy + Math.sin(ta) * rr * (0.72 + m.z * 0.28)
      const trail = ctx.createLinearGradient(tx, ty, m.x, m.y)
      trail.addColorStop(0, css(col, 0))
      trail.addColorStop(1, css(col, alpha))
      ctx.strokeStyle = trail
      ctx.lineCap = 'round'
      ctx.lineWidth = size * 1.4
      ctx.beginPath()
      ctx.moveTo(tx, ty)
      ctx.lineTo(m.x, m.y)
      ctx.stroke()
      ctx.fillStyle = css(col, alpha)
      ctx.beginPath()
      ctx.arc(m.x, m.y, size, 0, Math.PI * 2)
      ctx.fill()
    }

    // Synapses: gradient lines between nearby hubs, brighter with sound.
    const maxD = R * (0.32 + f.level * 0.25)
    ctx.lineWidth = 0.9 + f.beat * 1.2
    for (let i = 0; i < COUNT; i++) {
      const a = motes[i]
      if (!a.hub) continue
      for (let j = i + 1; j < COUNT; j++) {
        const b = motes[j]
        if (!b.hub) continue
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        if (d > maxD) continue
        const s = 1 - d / maxD
        const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
        g.addColorStop(0, css(tone(f, 0), s * (0.2 + f.activity * 0.6)))
        g.addColorStop(1, css(tone(f, 1), s * (0.2 + f.activity * 0.6)))
        ctx.strokeStyle = g
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
      // Hubs reach to the core on strong beats.
      if (f.beat > 0.5 && a.z > 0.6) {
        const g = ctx.createLinearGradient(cx, cy, a.x, a.y)
        g.addColorStop(0, 'rgba(255,255,255,0)')
        g.addColorStop(1, css(tone(f, 1), (f.beat - 0.5) * 0.8))
        ctx.strokeStyle = g
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.lineTo(a.x, a.y)
        ctx.stroke()
      }
    }
    ctx.globalCompositeOperation = 'source-over'
  }
}

export const VISUALIZERS: Visualizer[] = [
  { id: 'halo', name: 'Halo ring', kind: 'circular', style: 'solid', blurb: 'Mirrored radial bars with peak-hold dots. Rotates faster as you speak.', create: haloRing },
  { id: 'aurora', name: 'Aurora orb', kind: 'circular', style: 'gradient', blurb: 'Three lagging spectral blobs, conic-gradient edges, additive glow.', create: auroraOrb },
  { id: 'segments', name: 'LED segment EQ', kind: 'linear', style: 'solid', blurb: 'Segmented bars with falling peak caps; top segments switch to the accent.', create: segmentEq },
  { id: 'ribbon', name: 'Ribbon EQ + scope', kind: 'linear', style: 'gradient', blurb: 'Mirrored, lens-tapered spectrum ribbons with an oscilloscope trace.', create: ribbonEq },
  { id: 'mesh', name: 'Neural mesh', kind: 'organic', style: 'solid', blurb: 'Impulses travel node to node on each syllable; a lub-dub heartbeat at rest.', create: neuralMesh },
  { id: 'swarm', name: 'Synapse swarm', kind: 'organic', style: 'gradient', blurb: 'Orbiting motes with trails, gradient synapses and a beating core.', create: synapseSwarm },
]
