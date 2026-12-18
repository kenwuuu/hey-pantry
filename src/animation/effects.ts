import { clamp } from '../spatial/vec'
import { surfacePerimeter } from './perimeter'
import type { AnimationSurface } from './surfaces'

export interface AnimationFrame {
  elapsedMs: number
  progress: number
}

type AnimationDefinition = { durationMs: number } & (
  | {
    kind: 'surface'
    /** Prepare the geometry once, then draw each face in metres from its top-left corner. */
    prepare(surfaces: readonly AnimationSurface[]): (
      ctx: CanvasRenderingContext2D, surface: AnimationSurface, frame: AnimationFrame,
    ) => void
  }
  | {
    kind: 'canvas'
    /** Draw once on a shared 2D canvas. Faces display their respective regions. */
    draw(ctx: CanvasRenderingContext2D, width: number, height: number, frame: AnimationFrame): void
  }
)

function prepareTrace(surfaces: readonly AnimationSurface[], individual: boolean) {
  const group = individual ? null : surfacePerimeter(surfaces).segments
  const paths = new Map(surfaces.map((surface) => {
    const segments = group ?? surfacePerimeter([surface]).segments
    return [surface.id, {
      edgeCount: segments.length,
      edges: segments.map((segment, index) => ({ segment, index })).filter(({ segment }) => segment.surfaceId === surface.id),
    }]
  }))

  return (ctx: CanvasRenderingContext2D, surface: AnimationSurface, { progress }: AnimationFrame) => {
    const path = paths.get(surface.id)
    if (!path) return
    const tip = path.edgeCount * Math.min(1, progress / 0.76)
    const fade = clamp((1 - progress) / 0.14, 0, 1)
    ctx.lineCap = 'round'
    for (const { segment, index } of path.edges) {
      const fraction = clamp(tip - index, 0, 1)
      if (!fraction) continue
      const { uvA: a, uvB: b } = segment
      const { widthM: w, heightM: h } = surface
      ctx.beginPath()
      ctx.moveTo(a.x * w, a.y * h)
      ctx.lineTo((a.x + (b.x - a.x) * fraction) * w, (a.y + (b.y - a.y) * fraction) * h)
      ctx.strokeStyle = '#12bdb2'
      ctx.lineWidth = 0.044
      ctx.globalAlpha = 0.34 * fade
      ctx.stroke()
      ctx.strokeStyle = '#8dfcef'
      ctx.lineWidth = 0.017
      ctx.globalAlpha = fade
      ctx.stroke()
    }
  }
}

const WAVE_MS = 1900
const RIPPLE_MS = 2800
const HOLD_MS = 3000
const HOLD_COLOR = 'rgba(39, 227, 209, 0.35)'

function waveGradient(gradient: CanvasGradient, retain: boolean, offset = 0, scale = 1) {
  gradient.addColorStop(offset, retain ? HOLD_COLOR : 'transparent')
  gradient.addColorStop(offset + 0.3 * scale, retain ? HOLD_COLOR : 'rgba(40, 117, 241, 0.2)')
  gradient.addColorStop(offset + 0.56 * scale, 'rgba(39, 227, 209, 0.55)')
  gradient.addColorStop(offset + 0.62 * scale, 'rgba(181, 255, 246, 0.9)')
  gradient.addColorStop(offset + 0.68 * scale, 'rgba(39, 227, 209, 0.4)')
  gradient.addColorStop(offset + scale, 'transparent')
}

function waveGeometry(width: number, height: number) {
  const angle = Math.atan2(-height * 0.6, width * 0.5)
  const x = Math.cos(angle)
  const y = Math.sin(angle)
  return { angle, x, y, reach: (width * x - height * y) / 2, band: Math.hypot(width * 0.5, height * 0.6) }
}

function drawWave(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number, retain = false) {
  const { x, y, reach, band } = waveGeometry(width, height)
  const length = retain ? band : band * 2
  const end = -reach + (2 * reach + length) * progress
  const start = end - length
  const wave = ctx.createLinearGradient(width / 2 + start * x, height / 2 + start * y,
    width / 2 + end * x, height / 2 + end * y)
  if (!retain) {
    // The visible grid is wider, but each end keeps its original gradient width.
    wave.addColorStop(0, 'transparent')
    wave.addColorStop(0.15, 'rgba(40, 117, 241, 0.2)')
    wave.addColorStop(0.31, HOLD_COLOR)
    waveGradient(wave, true, 0.5, 0.5)
  } else {
    waveGradient(wave, true)
  }
  ctx.fillStyle = wave
  ctx.fillRect(0, 0, width, height)
}

function drawRipple(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number, retain = false) {
  const reach = Math.hypot(width / 2, height / 2)
  const spacing = reach * 0.16
  const leadingRadius = (reach + spacing * 3) * progress
  const fade = clamp((1 - progress) / 0.16, 0, 1)

  for (let ring = 0; ring < 3; ring++) {
    const radius = leadingRadius - spacing * ring
    if (radius <= 0) continue
    const band = ctx.createRadialGradient(width / 2, height / 2, Math.max(0, radius - spacing / 2),
      width / 2, height / 2, radius + spacing / 2)
    if (!retain && ring === 2) {
      // Clear the area behind the final ripple while keeping the grid lit ahead of it.
      const mask = ctx.createRadialGradient(width / 2, height / 2, Math.max(0, radius - spacing / 2),
        width / 2, height / 2, radius + spacing / 2)
      mask.addColorStop(0, '#000')
      mask.addColorStop(0.3, '#000')
      mask.addColorStop(0.62, 'transparent')
      mask.addColorStop(1, 'transparent')
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'destination-out'
      ctx.fillStyle = mask
      ctx.fillRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'source-over'
    }
    const retainingFront = ring === 0
    waveGradient(band, retainingFront)
    ctx.globalAlpha = retainingFront ? 1 : fade * (1 - ring * 0.2) * clamp(radius / spacing, 0, 1)
    ctx.fillStyle = band
    ctx.fillRect(0, 0, width, height)
  }
}

function wipeWave(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number) {
  // Match the direction of the linear gradient's axis.
  const { angle, reach } = waveGeometry(width, height)
  const edge = reach * (2 * progress - 1)
  const extent = Math.hypot(width, height)
  ctx.save()
  ctx.translate(width / 2, height / 2)
  ctx.rotate(angle)
  ctx.fillRect(edge, -extent, reach - edge, extent * 2)
  ctx.restore()
}

function wipeRipple(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number) {
  const radius = Math.hypot(width / 2, height / 2) * progress
  ctx.beginPath()
  ctx.rect(0, 0, width, height)
  ctx.moveTo(width / 2 + radius, height / 2)
  ctx.arc(width / 2, height / 2, radius, 0, Math.PI * 2)
  ctx.closePath()
  ctx.fill('evenodd')
}

function withHold(durationMs: number, draw: typeof drawWave, wipe: typeof wipeWave): Extract<AnimationDefinition, { kind: 'canvas' }> {
  return {
    kind: 'canvas',
    durationMs: durationMs * 2 + HOLD_MS,
    draw(ctx, width, height, { elapsedMs }) {
      if (elapsedMs < durationMs) {
        draw(ctx, width, height, elapsedMs / durationMs, true)
        return
      }
      ctx.fillStyle = HOLD_COLOR
      if (elapsedMs < durationMs + HOLD_MS) {
        ctx.fillRect(0, 0, width, height)
        return
      }
      wipe(ctx, width, height, clamp((elapsedMs - durationMs - HOLD_MS) / durationMs, 0, 1))
    },
  }
}

export const animations = {
  'cabinet-trace': {
    kind: 'surface',
    durationMs: 3000,
    prepare: (surfaces) => prepareTrace(surfaces, false),
  },
  'cabinet-trace-individual': {
    kind: 'surface',
    durationMs: 3000,
    prepare: (surfaces) => prepareTrace(surfaces, true),
  },
  wave: {
    kind: 'canvas',
    durationMs: WAVE_MS,
    draw(ctx, width, height, { progress }) {
      drawWave(ctx, width, height, progress)
    },
  },
  ripple: {
    kind: 'canvas',
    durationMs: RIPPLE_MS,
    draw(ctx, width, height, { progress }) {
      drawRipple(ctx, width, height, progress)
    },
  },
  'wave-hold': withHold(WAVE_MS, drawWave, wipeWave),
  'ripple-hold': withHold(RIPPLE_MS, drawRipple, wipeRipple),
} satisfies Record<string, AnimationDefinition>

export type AnimationId = keyof typeof animations
