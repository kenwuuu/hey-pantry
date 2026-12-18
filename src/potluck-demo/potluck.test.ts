import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAnimation } from '../animation/playback'
import { createDefaultKitchen } from '../config/defaultKitchen'
import { initialRasterQuad } from '../spatial/rasterMapping'
import { layoutFor, spreadIngredients } from './layout'
import { gridLevel, levelsAt, stageAt, voiceLevelAt, nextBeat, previousBeat, resetBeat, setVoice, usePotluck } from './performance'
import { playRecording, stopRecording } from './recordings'
import { BEATS, INGREDIENTS } from './script'

vi.mock('./recordings', () => ({ playRecording: vi.fn(), stopRecording: vi.fn() }))

const beat = () => usePotluck.getState().beat
const levels = () => levelsAt(usePotluck.getState(), performance.now())

beforeEach(() => {
  vi.useFakeTimers()
  resetBeat()
})
afterEach(() => {
  resetBeat()
  vi.useRealTimers()
})

describe('potluck beats', () => {
  it('moves one beat at a time and stops at both ends', () => {
    previousBeat()
    expect(beat()).toBe(0)
    for (let i = 1; i < BEATS.length; i++) {
      nextBeat()
      expect(beat()).toBe(i)
    }
    nextBeat()
    expect(beat()).toBe(BEATS.length - 1)
    previousBeat()
    expect(beat()).toBe(BEATS.length - 2)
  })

  it('leaves no sweep running after going back or resetting', () => {
    for (const leave of [previousBeat, resetBeat]) {
      resetBeat()
      nextBeat()
      nextBeat()
      expect(useAnimation.getState().playback?.id).toBe('wave')
      vi.advanceTimersByTime(500)
      leave()
      expect(useAnimation.getState().playback).toBeNull()
      vi.advanceTimersByTime(10_000)
      expect(useAnimation.getState().playback).toBeNull()
    }
  })

  it('keeps the risotto, swaps the ribs for shelves, and goes black on reset', () => {
    for (let i = 0; i < 3; i++) nextBeat()
    vi.advanceTimersByTime(10_000)
    expect(levels()).toMatchObject({ risotto: 1, ribs: 1, shelves: 0 })
    nextBeat()
    expect(levels()).toMatchObject({ risotto: 1, ribs: 1 })
    vi.advanceTimersByTime(10_000)
    expect(levels()).toMatchObject({ risotto: 1, ribs: 0, shelves: 1 })
    resetBeat()
    expect(Object.values(levels()).every((level) => level === 0)).toBe(true)
  })

  it('shows the voice visual before the first press and fades it with the ending', () => {
    const voice = () => voiceLevelAt(usePotluck.getState(), performance.now())
    expect(voice()).toBe(1)
    for (let i = 1; i < BEATS.length; i++) {
      nextBeat()
      expect(voice()).toBe(1)
    }
    vi.advanceTimersByTime(10_000)
    expect(voice()).toBe(0)
    resetBeat()
    expect(voice()).toBe(1)
  })

  it('opens with no grid, keeps the grid lit through every beat, and ends black', () => {
    const stage = () => stageAt(usePotluck.getState(), performance.now())
    expect(stage()).toBe(0)
    nextBeat()
    const { openedAt, startedAt } = usePotluck.getState()
    expect(openedAt).toBe(startedAt) // the wave starts with the line
    expect([0, 1900, 2300, 2700, 60_000].map(gridLevel)).toEqual([1, 1, 0.75, 0.5, 0.5])
    for (let i = 2; i < BEATS.length; i++) {
      expect(stage()).toBe(1)
      vi.advanceTimersByTime(10_000)
      nextBeat()
      expect(usePotluck.getState().openedAt).toBe(openedAt)
    }
    vi.advanceTimersByTime(5000)
    expect(stage()).toBe(1)
    vi.advanceTimersByTime(3000)
    expect(stage()).toBe(0)
  })

  it('plays one clip per beat with the recorded voice, and none with the browser voice', () => {
    const play = vi.mocked(playRecording)
    play.mockClear()
    for (let i = 1; i < BEATS.length; i++) nextBeat()
    expect(play.mock.calls.map(([src]) => src)).toEqual(BEATS.slice(1).map((b) => b.recording))
    expect(new Set(play.mock.calls.flat()).size).toBe(6)

    play.mockClear()
    vi.mocked(stopRecording).mockClear()
    setVoice('browser')
    expect(beat()).toBe(0)
    expect(stopRecording).toHaveBeenCalled()
    for (let i = 1; i < BEATS.length; i++) nextBeat()
    expect(play).not.toHaveBeenCalled()
    setVoice('recorded')
  })

  it('holds the picture through the last line, then goes black', () => {
    for (let i = 1; i < BEATS.length; i++) {
      nextBeat()
      vi.advanceTimersByTime(10_000 * Number(i < BEATS.length - 1))
    }
    vi.advanceTimersByTime(4000)
    expect(levels()).toMatchObject({ risotto: 1, shelves: 1 })
    vi.advanceTimersByTime(4000)
    expect(Object.values(levels()).every((level) => level === 0)).toBe(true)
  })
})

describe('ingredient layout', () => {
  const all = INGREDIENTS.flat().sort()

  it('shows every ingredient exactly once, however many cabinets there are', () => {
    for (let count = 1; count <= 20; count++) {
      const cabinets = spreadIngredients(count)
      expect(cabinets).toHaveLength(Math.min(count, all.length))
      expect(cabinets.flat(2).sort()).toEqual(all)
    }
    expect(spreadIngredients(INGREDIENTS.length)).toEqual(INGREDIENTS.map((group) => [group]))
  })

  it('uses whichever cabinets are mapped, apart from the risotto and voice ones', () => {
    const config = createDefaultKitchen()
    const { resolution } = config.projector
    const corners = initialRasterQuad(resolution, 1)
    const u2 = config.cabinets.find((c) => c.id === 'U2')!
    config.cabinets.push({ ...u2, id: 'U8', label: 'U8' }, { ...u2, id: 'U10', label: 'U10' })
    config.rasterMappings = ['U1', 'U2', 'U8', 'U10'].map((surfaceId) => ({ surfaceId, resolution, corners }))
    const used = (enabled: boolean) => layoutFor(config, { enabled, cabinetId: null }).shelves.map((s) => s.cabinetId)
    expect(used(false)).toEqual(['U1', 'U8', 'U10'])
    expect(used(true)).toEqual(['U8', 'U10'])
    expect(layoutFor(config, { enabled: true, cabinetId: null }).dishes).toEqual({ risotto: 'U2', ribs: 'U8' })
    config.rasterMappings = []
    expect(layoutFor(config, { enabled: true, cabinetId: null }).shelves).toEqual([])
  })
})
