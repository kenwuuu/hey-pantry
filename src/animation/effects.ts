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

export const animations = {
  'cabinet-trace': {
    kind: 'surface',
    durationMs: 3000,
    prepare(surfaces) {
      const { segments, length } = surfacePerimeter(surfaces)
      const bySurface = new Map(surfaces.map(({ id }) => [id, segments.filter((segment) => segment.surfaceId === id)]))
      return (ctx, surface, { progress }) => {
        const tip = length * Math.min(1, progress / 0.76)
        const fade = clamp((1 - progress) / 0.14, 0, 1)
        ctx.lineCap = 'round'
        for (const segment of bySurface.get(surface.id) ?? []) {
          const fraction = clamp((tip - segment.start) / segment.length, 0, 1)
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
    },
  },
  wave: {
    kind: 'canvas',
    durationMs: 1900,
    draw(ctx, width, height, { progress }) {
      const span = width * 0.25
      const crest = (width + span * 2) * progress - span
      const wave = ctx.createLinearGradient(crest - span, height * 0.8, crest + span, height * 0.2)
      wave.addColorStop(0, 'transparent')
      wave.addColorStop(0.3, 'rgba(40, 117, 241, 0.2)')
      wave.addColorStop(0.56, 'rgba(39, 227, 209, 0.55)')
      wave.addColorStop(0.62, 'rgba(181, 255, 246, 0.9)')
      wave.addColorStop(0.68, 'rgba(39, 227, 209, 0.4)')
      wave.addColorStop(1, 'transparent')
      ctx.fillStyle = wave
      ctx.fillRect(0, 0, width, height)
    },
  },
} satisfies Record<string, AnimationDefinition>

export type AnimationId = keyof typeof animations
