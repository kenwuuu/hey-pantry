import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultKitchen } from '../config/defaultKitchen'
import { getProvider, reloadInventory, startProvider } from '../state/runtime'
import { app } from '../state/store'
import { canvasLayout } from './canvas'
import { surfacePerimeter } from './perimeter'
import { stopAnimation, useAnimation } from './playback'
import { targetSurfaces } from './surfaces'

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
    vi.advanceTimersByTime(2500)
    send('Play a wave on cabinet U 2')
    expect(useAnimation.getState().playback).toMatchObject({ id: 'wave', target: { kind: 'surfaces', ids: ['U2'] } })
    send('Play a wave on cabinet missing')
    expect(app.get().voice.at(-1)?.status).toBe('failed')
    vi.advanceTimersByTime(1000)
    expect(useAnimation.getState().playback?.id).toBe('wave')
    vi.advanceTimersByTime(900)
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
