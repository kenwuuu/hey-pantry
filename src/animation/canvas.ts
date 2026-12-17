import type { AnimationFrame } from './effects'
import { animations, type AnimationId } from './effects'
import { SURFACE_JOIN_TOLERANCE_M, type AnimationSurface } from './surfaces'

interface Region {
  x: number
  y: number
  width: number
  height: number
}

function shareVerticalEdge(left: AnimationSurface, right: AnimationSurface) {
  const [, a, bottomA] = left.corners
  const [b, , , bottomB] = right.corners
  return Math.hypot(a.x - b.x, a.y - b.y) <= SURFACE_JOIN_TOLERANCE_M &&
    Math.min(a.z, b.z) - Math.max(bottomA.z, bottomB.z) > SURFACE_JOIN_TOLERANCE_M
}

/** Unfold neighbouring faces along shared vertical edges and retain their kitchen heights. */
export function canvasLayout(surfaces: readonly AnimationSurface[]) {
  if (!surfaces.length) return { width: 0, height: 0, regions: new Map<string, Region>() }
  const positions = new Map<string, number>()
  for (const surface of surfaces) {
    if (positions.has(surface.id)) continue
    positions.set(surface.id, surface.layoutX)
    const connected = [surface]
    for (const current of connected) {
      const x = positions.get(current.id)!
      for (const neighbour of surfaces) {
        if (positions.has(neighbour.id)) continue
        if (shareVerticalEdge(current, neighbour)) positions.set(neighbour.id, x + current.widthM)
        else if (shareVerticalEdge(neighbour, current)) positions.set(neighbour.id, x - neighbour.widthM)
        else continue
        connected.push(neighbour)
      }
    }
  }
  const left = Math.min(...positions.values())
  const top = Math.max(...surfaces.map((surface) => surface.corners[0].z))
  const regions = new Map(surfaces.map((surface) => [surface.id, {
    x: positions.get(surface.id)! - left,
    y: top - surface.corners[0].z,
    width: surface.widthM,
    height: surface.heightM,
  }]))
  return {
    width: Math.max(...[...regions.values()].map((region) => region.x + region.width)),
    height: Math.max(...[...regions.values()].map((region) => region.y + region.height)),
    regions,
  }
}

function newCanvas(width: number, height: number, maxSize: number) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(480, maxSize / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  return canvas
}

export function prepareAnimation(id: AnimationId, surfaces: readonly AnimationSurface[]) {
  const effect = animations[id]
  const drawSurface = effect.kind === 'surface' ? effect.prepare(surfaces) : null
  const layout = effect.kind === 'canvas' ? canvasLayout(surfaces) : null
  const shared = layout?.width ? newCanvas(layout.width, layout.height, 1536) : null
  const sharedContext = shared?.getContext('2d')
  return {
    frame(elapsedMs: number): AnimationFrame | null {
      if (elapsedMs < 0 || elapsedMs >= effect.durationMs) return null
      const frame = { elapsedMs, progress: elapsedMs / effect.durationMs }
      if (effect.kind === 'canvas' && shared && sharedContext) {
        sharedContext.save()
        sharedContext.clearRect(0, 0, shared.width, shared.height)
        effect.draw(sharedContext, shared.width, shared.height, frame)
        sharedContext.restore()
      }
      return frame
    },
    face(surface: AnimationSurface) {
      const canvas = newCanvas(surface.widthM, surface.heightM, 768)
      const ctx = canvas.getContext('2d')
      const region = layout?.regions.get(surface.id)
      return {
        canvas,
        draw(frame: AnimationFrame) {
          if (!ctx) return
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          if (drawSurface) {
            ctx.save()
            ctx.scale(canvas.width / surface.widthM, canvas.height / surface.heightM)
            drawSurface(ctx, surface, frame)
            ctx.restore()
          } else if (shared && region) {
            const sx = shared.width / layout!.width
            const sy = shared.height / layout!.height
            ctx.drawImage(shared, region.x * sx, region.y * sy, region.width * sx, region.height * sy,
              0, 0, canvas.width, canvas.height)
          }
        },
      }
    },
  }
}
