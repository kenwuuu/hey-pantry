import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultKitchen } from '../config/defaultKitchen'
import { initialRasterQuad } from '../spatial/rasterMapping'
import { getProvider, reloadInventory, startProvider } from '../state/runtime'
import { app } from '../state/store'
import { canvasLayout } from './canvas'
import { animations } from './effects'
import { surfacePerimeter } from './perimeter'
import { stopAnimation, useAnimation } from './playback'
import { mappedAnimationFaces, targetSurfaces } from './surfaces'

describe('cabinet animation geometry', () => {
  it('traces through the angled corner as one loop and drops the shared door edges', () => {
    const surfaces = targetSurfaces(createDefaultKitchen(), { kind: 'surfaces', ids: ['U5', 'U1', 'U2'] })
    const { segments, length } = surfacePerimeter(surfaces)
    expect(segments).toHaveLength(8)
    expect(length).toBeCloseTo(surfaces.reduce((total, face) => total + 2 * face.widthM, 0) + 1.44)
    for (const [i, segment] of segments.entries()) {
      const next = segments[(i + 1) % segments.length]
      expect(segment.b.x).toBeCloseTo(next.a.x)
      expect(segment.b.y).toBeCloseTo(next.a.y)
      expect(segment.b.z).toBeCloseTo(next.a.z)
    }
  })

  it('keeps exposed portions of an edge when adjoining cabinet heights differ', () => {
    const config = createDefaultKitchen()
    const cabinet = config.cabinets.find((item) => item.id === 'U3')!
    cabinet.offset += 0.003
    cabinet.elevation += 0.2
    cabinet.height -= 0.4
    const surfaces = targetSurfaces(config, { kind: 'surfaces', ids: ['U2', 'U3'] })
    const { segments } = surfacePerimeter(surfaces)
    const exposed = segments.filter((segment) => segment.surfaceId === 'U2' && segment.uvA.x === 1 && segment.uvB.x === 1)
    expect(exposed).toHaveLength(2)
    for (const segment of exposed) expect(segment.length).toBeCloseTo(0.2)
  })

  it('draws a complete individual outline on each cabinet and omits shared edges in group mode', () => {
    const surfaces = targetSurfaces(createDefaultKitchen(), { kind: 'surfaces', ids: ['U2', 'U3'] })
    const individual = animations['cabinet-trace-individual'].prepare(surfaces)
    const group = animations['cabinet-trace'].prepare(surfaces)
    const ctx = { beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() }
    const frame = { progress: 0.8, elapsedMs: 2400 }
    for (const surface of surfaces) {
      individual(ctx as unknown as CanvasRenderingContext2D, surface, frame)
      expect(ctx.lineTo).toHaveBeenCalledTimes(4)
      ctx.lineTo.mockClear()
      group(ctx as unknown as CanvasRenderingContext2D, surface, frame)
      expect(ctx.lineTo).toHaveBeenCalledTimes(3)
      ctx.lineTo.mockClear()
    }
  })

  it('allocates equal trace time to the long and short edges of a cabinet', () => {
    const config = createDefaultKitchen()
    const cabinet = config.cabinets.find((item) => item.id === 'U2')!
    cabinet.width = 1.2
    cabinet.height = 0.3
    const [surface] = targetSurfaces(config, { kind: 'surfaces', ids: ['U2'] })
    const ctx = { beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() }
    for (const id of ['cabinet-trace', 'cabinet-trace-individual'] as const) {
      const draw = animations[id].prepare([surface])
      const edgeTime = 3000 * 0.76 / 4
      draw(ctx as unknown as CanvasRenderingContext2D, surface, { progress: edgeTime / 6000, elapsedMs: edgeTime / 2 })
      expect(ctx.lineTo).toHaveBeenLastCalledWith(surface.widthM / 2, 0)
      ctx.lineTo.mockClear()
      draw(ctx as unknown as CanvasRenderingContext2D, surface, { progress: edgeTime * 1.5 / 3000, elapsedMs: edgeTime * 1.5 })
      expect(ctx.lineTo).toHaveBeenCalledTimes(2)
      expect(ctx.lineTo.mock.lastCall?.[0]).toBeCloseTo(surface.widthM)
      expect(ctx.lineTo.mock.lastCall?.[1]).toBeCloseTo(surface.heightM / 2)
      ctx.lineTo.mockClear()
    }
  })

  it('uses one canvas across adjoining faces and preserves the gap to a detached face', () => {
    const config = createDefaultKitchen()
    const surfaces = targetSurfaces(config, { kind: 'surfaces', ids: ['U5', 'U1', 'U2', 'U4'] })
    const { regions } = canvasLayout(surfaces)
    const left = regions.get('U5')!
    const corner = regions.get('U1')!
    const back = regions.get('U2')!
    const detached = regions.get('U4')!
    expect(left.x + left.width).toBeCloseTo(corner.x)
    expect(corner.x + corner.width).toBeCloseTo(back.x)
    expect(detached.x).toBeGreaterThan(back.x + back.width)
  })

  it('prepares projector effects using only calibrated faces at the current raster resolution', () => {
    const config = createDefaultKitchen()
    const resolution = config.projector.resolution
    const corners = initialRasterQuad(resolution, 1)
    config.rasterMappings = [
      { surfaceId: 'U2', resolution, corners },
      { surfaceId: 'U3', resolution: { width: 1920, height: 1080 }, corners },
      { surfaceId: 'B1', resolution, corners },
    ]
    const targets = targetSurfaces(config, { kind: 'cabinets' })
    const mapped = mappedAnimationFaces(config, targets).map(({ surface }) => surface)
    expect(mapped.map(({ id }) => id)).toEqual(['U2'])
    expect(surfacePerimeter(mapped).segments).toHaveLength(4)
    expect(canvasLayout(mapped).width).toBeCloseTo(mapped[0].widthM)
  })
})

describe('wave and ripple effects', () => {
  it('extends the standard wave grid without stretching the leading gradient, and uses the same reveal for ripple', () => {
    const gradients: { addColorStop: ReturnType<typeof vi.fn> }[] = []
    const makeGradient = () => {
      const gradient = { addColorStop: vi.fn() }
      gradients.push(gradient)
      return gradient
    }
    const compositeOperations: string[] = []
    const ctx = {
      createLinearGradient: vi.fn((..._coords: number[]) => makeGradient()),
      createRadialGradient: vi.fn(() => makeGradient()),
      globalCompositeOperation: 'source-over',
      fillRect: vi.fn(() => compositeOperations.push(ctx.globalCompositeOperation)),
    }
    const canvasContext = ctx as unknown as CanvasRenderingContext2D
    animations.wave.draw(canvasContext, 640, 360, { progress: 0.5, elapsedMs: 950 })
    animations['wave-hold'].draw(canvasContext, 640, 360, { progress: 0.5, elapsedMs: 950 })
    animations.ripple.draw(canvasContext, 640, 360, { progress: 0.5, elapsedMs: 1400 })
    const [standard, held, reveal] = gradients
    const length = ([x1, y1, x2, y2]: number[]) => Math.hypot(x2 - x1, y2 - y1)
    expect(length(ctx.createLinearGradient.mock.calls[0])).toBeCloseTo(2 * length(ctx.createLinearGradient.mock.calls[1]))
    expect(standard.addColorStop.mock.calls.slice(-6)).toEqual(held.addColorStop.mock.calls.map(([offset, color]) => [0.5 + offset * 0.5, color]))
    expect(reveal.addColorStop.mock.calls).toEqual(held.addColorStop.mock.calls)
    expect(ctx.createRadialGradient).toHaveBeenCalledTimes(4)
    expect(compositeOperations).toContain('destination-out')
    expect(ctx.globalCompositeOperation).toBe('source-over')
  })

  it.each(['wave', 'ripple'] as const)('holds the completed %s for three seconds, then wipes away with matching geometry', (id) => {
    const sweepMs = animations[id].durationMs
    const effect = animations[`${id}-hold`]
    expect(effect.durationMs).toBe(sweepMs * 2 + 3000)
    const ctx = {
      fillRect: vi.fn(), globalAlpha: 1, createLinearGradient: vi.fn(), createRadialGradient: vi.fn(),
      save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
      beginPath: vi.fn(), rect: vi.fn(), moveTo: vi.fn(), arc: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
    }
    const canvasContext = ctx as unknown as CanvasRenderingContext2D
    for (const elapsedMs of [sweepMs, sweepMs + 2900]) {
      effect.draw(canvasContext, 640, 360, { elapsedMs, progress: elapsedMs / effect.durationMs })
      expect(ctx.globalAlpha).toBe(1)
      expect(ctx.fillRect).toHaveBeenLastCalledWith(0, 0, 640, 360)
    }
    const elapsedMs = sweepMs * 1.5 + 3000
    effect.draw(canvasContext, 640, 360, { elapsedMs, progress: elapsedMs / effect.durationMs })
    expect(ctx.globalAlpha).toBe(1)
    expect(ctx.createLinearGradient).not.toHaveBeenCalled()
    expect(ctx.createRadialGradient).not.toHaveBeenCalled()
    if (id === 'wave') {
      expect(ctx.rotate).toHaveBeenCalledWith(Math.atan2(-360 * 0.6, 640 * 0.5))
      expect(ctx.fillRect.mock.lastCall?.[0]).toBeCloseTo(0)
    } else {
      expect(ctx.arc).toHaveBeenCalledWith(320, 180, Math.hypot(320, 180) / 2, 0, Math.PI * 2)
      expect(ctx.fill).toHaveBeenCalledWith('evenodd')
    }
  })
})

describe('voice animation playback', () => {
  afterEach(() => {
    getProvider()?.stop()
    stopAnimation()
    vi.useRealTimers()
  })

  it('starts only valid cues, replaces the current effect, and expires on its own timeline', () => {
    vi.useFakeTimers()
    startProvider('simulation')
    const send = (transcript: string, asrConfidence = 1) => app.get().send({ type: 'voice.utterance', transcript, asrConfidence })
    send('Trace the cabinets', 0.4)
    expect(useAnimation.getState().playback).toBeNull()
    send('Trace the cabinets')
    expect(useAnimation.getState().playback).toMatchObject({ id: 'cabinet-trace', target: { kind: 'cabinets' } })
    send('Trace individual cabinets')
    expect(useAnimation.getState().playback).toMatchObject({ id: 'cabinet-trace-individual', target: { kind: 'cabinets' } })
    send('Trace cabinet groups')
    expect(useAnimation.getState().playback).toMatchObject({ id: 'cabinet-trace', target: { kind: 'cabinets' } })
    vi.advanceTimersByTime(2500)
    send('Play a wave on cabinet U 2')
    expect(useAnimation.getState().playback).toMatchObject({ id: 'wave', target: { kind: 'surfaces', ids: ['U2'] } })
    send('Play a wave on cabinet missing')
    expect(app.get().voice.at(-1)?.status).toBe('failed')
    vi.advanceTimersByTime(1000)
    expect(useAnimation.getState().playback?.id).toBe('wave')
    vi.advanceTimersByTime(900)
    expect(useAnimation.getState().playback).toBeNull()
    send('Play a ripple on cabinet U2 and hold')
    expect(useAnimation.getState().playback).toMatchObject({ id: 'ripple-hold', target: { kind: 'surfaces', ids: ['U2'] } })
    vi.advanceTimersByTime(animations['ripple-hold'].durationMs - 1)
    expect(useAnimation.getState().playback?.id).toBe('ripple-hold')
    vi.advanceTimersByTime(1)
    expect(useAnimation.getState().playback).toBeNull()
  })

  it('traces the cabinet after a successful ingredient lookup', async () => {
    startProvider('simulation')
    await reloadInventory()
    app.get().send({ type: 'voice.utterance', transcript: 'Where is the cumin?' })
    await vi.waitFor(() => expect(useAnimation.getState().playback).toMatchObject({
      id: 'cabinet-trace', target: { kind: 'surfaces', ids: ['U3'] },
    }))
  })
})
