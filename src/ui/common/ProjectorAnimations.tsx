import { useEffect, useRef } from 'react'
import { prepareAnimation } from '../../animation/canvas'
import { useAnimationSurfaces } from '../../animation/playback'
import type { KitchenConfig } from '../../contracts/kitchen'
import { rasterQuadHomography } from '../../spatial/homography'
import { rasterMappingFor } from '../../spatial/rasterMapping'
import { drawMappedCanvas } from './canvasWarp'

export function ProjectorAnimations({ config }: { config: KitchenConfig }) {
  const { playback, surfaces } = useAnimationSurfaces(config)
  const out = useRef<HTMLCanvasElement>(null)
  const { width, height } = config.projector.resolution

  useEffect(() => {
    const canvas = out.current
    const ctx = canvas?.getContext('2d')
    const clockWindow = canvas?.ownerDocument.defaultView
    if (!playback || !ctx || !clockWindow) return

    const animation = prepareAnimation(playback.id, surfaces)
    const faces = surfaces.flatMap((surface) => {
      const corners = surface.projectable ? rasterMappingFor(config, surface.id)?.corners : null
      const warp = corners && rasterQuadHomography(corners)
      return corners && warp ? [{ corners, warp, face: animation.face(surface) }] : []
    })
    if (!faces.length) return

    let next = 0
    const draw = () => {
      // Start times use the dashboard clock, including when RAF runs in the projector popup.
      const frame = animation.frame(performance.now() - playback.startedAt)
      ctx.clearRect(0, 0, width, height)
      if (!frame) return
      for (const { corners, warp, face } of faces) {
        face.draw(frame)
        drawMappedCanvas(ctx, face.canvas, warp, corners, 6)
      }
      next = clockWindow.requestAnimationFrame(draw)
    }
    draw()
    return () => {
      clockWindow.cancelAnimationFrame(next)
      ctx.clearRect(0, 0, width, height)
    }
  }, [config, height, playback, surfaces, width])

  if (!playback) return null
  return <canvas ref={out} aria-hidden="true" width={width} height={height} style={{
    position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain',
    pointerEvents: 'none', mixBlendMode: 'screen',
  }} />
}
