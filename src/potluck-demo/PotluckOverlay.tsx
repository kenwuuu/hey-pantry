import { useEffect, useMemo, useRef } from 'react'
import { prepareAnimation } from '../animation/canvas'
import { animations } from '../animation/effects'
import { useAnimation } from '../animation/playback'
import { mappedAnimationFaces, targetSurfaces } from '../animation/surfaces'
import type { KitchenConfig } from '../contracts/kitchen'
import { surfaceFace } from '../spatial/surfaces'
import { drawMappedCanvas } from '../ui/common/canvasWarp'
import { useVoiceProjection, voiceTarget } from '../voiceviz/projectionSettings'
import { voiceAudio } from '../voiceviz/voiceAudio'
import { VISUALIZERS } from '../voiceviz/visualizers'
import { drawDish, drawPaper, ink } from './draw'
import { Ingredients } from './Ingredients'
import { layoutFor } from './layout'
import { gridLevel, levelsAt, stageAt, usePotluck, voiceLevelAt } from './performance'
import { BRIGHT, DISHES, potluckActive, SWEEP_TARGET, type DishId } from './script'

const FACE_WIDTH = 640

/**
 * The whole demo picture: grid, waves, voice visual and dishes, under the ingredient names. It is opaque and sits above
 * the app's own layers, so the opening is black apart from the voice visual. Mounted in the dashboard and the projector
 * popup at once, so it only ever reads the demo state.
 */
export function PotluckOverlay({ config }: { config: KitchenConfig }) {
  return potluckActive ? <ActiveOverlay config={config} /> : null
}

function ActiveOverlay({ config }: { config: KitchenConfig }) {
  const { enabled, cabinetId, visual } = useVoiceProjection()
  const out = useRef<HTMLCanvasElement>(null)
  const { width, height } = config.projector.resolution
  const { dishes, shelves } = useMemo(() => layoutFor(config, { enabled, cabinetId }), [cabinetId, config, enabled])

  useEffect(() => {
    const canvas = out.current
    const ctx = canvas?.getContext('2d')
    const view = canvas?.ownerDocument.defaultView
    if (!ctx || !view) return
    const newCanvas = (aspect: number) => {
      const c = view.document.createElement('canvas')
      c.width = FACE_WIDTH
      c.height = Math.max(1, Math.round(FACE_WIDTH / aspect))
      return { canvas: c, ctx: c.getContext('2d')! }
    }

    const voiceId = enabled ? voiceTarget(config, cabinetId)?.id : undefined
    const mapped = mappedAnimationFaces(config, targetSurfaces(config, SWEEP_TARGET))
    const surfaces = mapped.map(({ surface }) => surface)
    const opening = prepareAnimation('wave-hold', surfaces)
    const wave = prepareAnimation('wave', surfaces)
    const images = Object.fromEntries((Object.keys(DISHES) as DishId[]).map((id) => {
      const image = new Image()
      image.src = DISHES[id].image
      return [id, image]
    })) as Record<DishId, HTMLImageElement>

    const cabinets = mapped.map(({ surface, corners, warp }) => {
      const { contentWidth, contentHeight } = surfaceFace(config.cabinets.find((c) => c.id === surface.id)!, config)
      const aspect = contentWidth / contentHeight
      return {
        corners, warp,
        face: newCanvas(aspect),
        opening: opening.face(surface),
        wave: wave.face(surface),
        dishes: (Object.keys(DISHES) as DishId[]).filter((id) => dishes[id] === surface.id),
        voice: surface.id === voiceId ? newCanvas(aspect) : null,
      }
    })
    const drawVoice = (VISUALIZERS.find((v) => v.id === visual) ?? VISUALIZERS[0]).create({ transparent: true })

    // Shared scratch space: the part of a door the opening wave has turned bright.
    const revealed = newCanvas(1)

    let raf = 0
    const loop = () => {
      raf = view.requestAnimationFrame(loop)
      // The dashboard's clock, even when this canvas is in the popup.
      const now = performance.now()
      const state = usePotluck.getState()
      const stage = stageAt(state, now)
      const voiceLevel = voiceLevelAt(state, now)
      ctx.globalAlpha = 1
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, width, height)
      const sound = voiceAudio.tick()
      if (voiceLevel <= 0) return

      const levels = levelsAt(state, now)
      const sinceOpening = now - state.openedAt
      // Once its wave has crossed, the opening stays on the lit grid it leaves behind.
      const openingFrame = stage > 0 && opening.frame(Math.min(sinceOpening, animations.wave.durationMs))
      const opened = sinceOpening >= animations.wave.durationMs
      const { playback } = useAnimation.getState()
      const waveFrame = playback?.id === 'wave' ? wave.frame(now - playback.startedAt) : null

      for (const cabinet of cabinets) {
        const { canvas: faceCanvas, ctx: face } = cabinet.face
        const cover = (image: HTMLCanvasElement, alpha: number) => {
          face.globalAlpha = alpha
          face.drawImage(image, 0, 0, faceCanvas.width, faceCanvas.height)
          face.globalAlpha = 1
        }
        face.clearRect(0, 0, faceCanvas.width, faceCanvas.height)
        if (cabinet.voice) drawVoice(cabinet.voice.ctx, cabinet.voice.canvas.width, cabinet.voice.canvas.height, sound)
        if (openingFrame) cabinet.opening.draw(openingFrame)
        if (waveFrame) cabinet.wave.draw(waveFrame)
        if (state.bright && openingFrame) {
          // The opening wave uncovers the bright door; until it arrives, the voice visual is still light on black.
          if (opened) {
            face.globalAlpha = stage
            drawPaper(face)
            face.globalAlpha = 1
          } else {
            if (cabinet.voice) cover(cabinet.voice.canvas, stage)
            const { canvas: mask, ctx: reveal } = revealed
            reveal.clearRect(0, 0, mask.width, mask.height)
            // Stacked, the wave's translucent trail becomes solid.
            for (let i = 0; i < 10; i++) reveal.drawImage(cabinet.opening.canvas, 0, 0, mask.width, mask.height)
            drawPaper(reveal, 'source-in')
            cover(mask, stage)
          }
          if (waveFrame) {
            ink(cabinet.wave.canvas.getContext('2d')!, BRIGHT.wave, 1)
            cover(cabinet.wave.canvas, stage)
          }
          if (cabinet.voice) {
            const { canvas, ctx: voice } = cabinet.voice
            ink(voice, BRIGHT.voice, 0.8)
            if (!opened) {
              voice.save()
              voice.setTransform(1, 0, 0, 1, 0, 0)
              voice.globalCompositeOperation = 'destination-in'
              voice.drawImage(revealed.canvas, 0, 0, canvas.width, canvas.height)
              voice.restore()
            }
            cover(canvas, stage)
          }
        } else {
          if (openingFrame) cover(cabinet.opening.canvas, gridLevel(sinceOpening) * stage)
          if (waveFrame) cover(cabinet.wave.canvas, stage)
          if (cabinet.voice) cover(cabinet.voice.canvas, voiceLevel)
        }
        for (const id of cabinet.dishes) if (levels[id] > 0) drawDish(face, images[id], levels[id], now)
        // Six subdivisions, like the app's animations, so the grid looks the same as theirs.
        drawMappedCanvas(ctx, faceCanvas, cabinet.warp, cabinet.corners, 6)
      }
    }
    loop()
    return () => view.cancelAnimationFrame(raf)
  }, [cabinetId, config, dishes, enabled, height, visual, width])

  return <>
    <canvas ref={out} data-potluck="" aria-hidden="true" width={width} height={height} style={{
      position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain',
      pointerEvents: 'none', zIndex: 2,
    }} />
    <Ingredients config={config} shelves={shelves} />
  </>
}
