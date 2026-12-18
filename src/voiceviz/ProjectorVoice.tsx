import { useEffect, useRef } from 'react'
import type { KitchenConfig } from '../contracts/kitchen'
import { rasterQuadHomography } from '../spatial/homography'
import { rasterMappingFor } from '../spatial/rasterMapping'
import { surfaceFace } from '../spatial/surfaces'
import { drawMappedCanvas } from '../ui/common/canvasWarp'
import { useVoiceProjection, voiceTarget } from './projectionSettings'
import { voiceAudio } from './voiceAudio'
import { VISUALIZERS } from './visualizers'

const FACE_WIDTH = 640

/**
 * Voice feedback warped onto one fixed cabinet in the projector raster.
 * Layered above the recipe content and blended with `screen`, so black stays dark.
 */
export function ProjectorVoice({ config }: { config: KitchenConfig }) {
  const { enabled, cabinetId, visual, idle } = useVoiceProjection()
  const out = useRef<HTMLCanvasElement>(null)
  const { width, height } = config.projector.resolution
  const target = enabled ? voiceTarget(config, cabinetId) : null
  const cabinet = target && config.cabinets.find((c) => c.id === target.id)

  useEffect(() => {
    const canvas = out.current
    const ctx = canvas?.getContext('2d')
    const view = canvas?.ownerDocument.defaultView
    const corners = cabinet ? rasterMappingFor(config, cabinet.id)?.corners : null
    const warp = corners && rasterQuadHomography(corners)
    const viz = VISUALIZERS.find((v) => v.id === visual) ?? VISUALIZERS[0]
    if (!ctx || !view || !cabinet || !corners || !warp) return

    const face = surfaceFace(cabinet, config)
    const aspect = face.contentWidth / face.contentHeight
    const faceCanvas = view.document.createElement('canvas')
    faceCanvas.width = FACE_WIDTH
    faceCanvas.height = Math.max(1, Math.round(FACE_WIDTH / aspect))
    const faceCtx = faceCanvas.getContext('2d')!
    const draw = viz.create({ transparent: true })
    let alpha = 0
    let raf = 0
    const loop = () => {
      const f = voiceAudio.tick()
      const show = idle === 'heartbeat' ? 1 : Math.min(1, f.activity * 1.6)
      alpha += (show - alpha) * Math.min(1, f.dt * 6)
      ctx.clearRect(0, 0, width, height)
      if (alpha > 0.01) {
        draw(faceCtx, faceCanvas.width, faceCanvas.height, f)
        ctx.globalAlpha = alpha
        drawMappedCanvas(ctx, faceCanvas, warp, corners, 6)
        ctx.globalAlpha = 1
      }
      raf = view.requestAnimationFrame(loop)
    }
    loop()
    return () => {
      view.cancelAnimationFrame(raf)
      ctx.clearRect(0, 0, width, height)
    }
  }, [cabinet, config, height, idle, visual, width])

  if (!cabinet) return null
  return <canvas ref={out} aria-hidden="true" width={width} height={height} style={{
    position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain',
    pointerEvents: 'none', mixBlendMode: 'screen', zIndex: 1,
  }} />
}
