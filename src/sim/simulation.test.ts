import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultKitchen, withCamera } from '../config/defaultKitchen'
import { applyHomography, estimateHomography } from '../spatial/homography'
import type { SystemEvent } from '../contracts/events'
import type { KitchenConfig } from '../contracts/kitchen'
import type { ProviderListeners } from '../contracts/provider'
import type { RecipeProgress } from '../contracts/recipe'
import type { TelemetryFrame } from '../contracts/telemetry'
import type { VoiceCommand } from '../contracts/voice'
import { LocalInventoryRepository } from '../inventory/repository'
import { FrameDeriver } from '../providers/derive'
import { initialRasterQuad } from '../spatial/rasterMapping'
import { parseUtterance } from '../voice/parser'
import { SimulationProvider } from './SimulationProvider'

const demoConfig = createDefaultKitchen()
demoConfig.projector.mountMode = 'motorized'

function harness(config: KitchenConfig = demoConfig) {
  const frames: TelemetryFrame[] = []
  const events: SystemEvent[] = []
  const voice: VoiceCommand[] = []
  const recipes: RecipeProgress[] = []
  let invChanged = 0
  const l: ProviderListeners = {
    frame: (f) => frames.push(f),
    event: (e) => events.push(e),
    voice: (v) => voice.push(v),
    recipe: (recipe) => recipes.push(recipe),
    status: () => {},
    inventoryChanged: () => invChanged++,
  }
  const repo = new LocalInventoryRepository()
  const sim = new SimulationProvider(repo)
  sim.start(config, l)
  const last = () => frames[frames.length - 1]
  return { sim, frames, events, voice, recipes, repo, last, invChanged: () => invChanged }
}

describe('simulation pipeline', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'performance', 'Date'] }))
  afterEach(() => vi.useRealTimers())

  it('acquires a confirmed track that agrees with ground truth', () => {
    const h = harness()
    vi.advanceTimersByTime(3000)
    const f = h.last()
    expect(f.track.status).toBe('confirmed')
    const e = Math.hypot(f.track.position!.x - f.truth!.position.x, f.track.position!.y - f.truth!.position.y)
    expect(e).toBeLessThan(0.12)
    expect(f.health.camera.fps).toBeGreaterThanOrEqual(28)
    h.sim.stop()
  })

  it('the estimate does not depend on the camera resolution', () => {
    for (const [width, height] of [[640, 360], [1920, 1080]]) {
      const cfg = withCamera(demoConfig, { ...demoConfig.camera, resolution: { width, height } })
      const h = harness(cfg)
      vi.advanceTimersByTime(3000)
      const f = h.last()
      expect(f.track.status).toBe('confirmed')
      expect(Math.hypot(f.track.position!.x - f.truth!.position.x, f.track.position!.y - f.truth!.position.y)).toBeLessThan(0.12)
      h.sim.stop()
    }
  })

  it('a resolution change keeps measured markers on the same floor spots', () => {
    const measured = { ...demoConfig, floorCalibrationMeasured: true }
    const cfg = withCamera(measured, { ...demoConfig.camera, resolution: { width: 640, height: 360 } })
    const before = estimateHomography(measured.floorCalibration.map((m) => ({ x: m.image.u, y: m.image.v })), measured.floorCalibration.map((m) => m.floor))!
    const after = estimateHomography(cfg.floorCalibration.map((m) => ({ x: m.image.u, y: m.image.v })), cfg.floorCalibration.map((m) => m.floor))!
    const a = applyHomography(before, { x: 900, y: 500 })!
    const b = applyHomography(after, { x: 450, y: 250 })!
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-9)
    // moving a measured camera's model does not overwrite what was clicked
    const moved = withCamera(measured, { ...demoConfig.camera, position: { ...demoConfig.camera.position, x: 0.5 } })
    expect(moved.floorCalibration).toEqual(measured.floorCalibration)
  })

  it('walking to a cabinet moves the projection there, with dwell and slew', () => {
    const h = harness()
    vi.advanceTimersByTime(1500)
    h.sim.send({ type: 'sim.setTarget', target: { x: 3.2, y: 1.4 } })
    vi.advanceTimersByTime(6000)
    expect(h.last().selection.activeId).toBe('P1')
    h.sim.send({ type: 'sim.setTarget', target: { x: 1.05, y: 0.86 } })
    vi.advanceTimersByTime(7000)
    const f = h.last()
    expect(f.selection.activeId).toBe('U2')
    expect(f.projector.surfaceId).toBe('U2')
    expect(f.projector.shutterOpen).toBe(true)
    expect(f.projector.contentFits).toBe(true)
    const trans = h.events.filter((e) => e.kind === 'transition')
    expect(trans.some((e) => e.data?.to === 'U2')).toBe(true)
    // the shutter was closed while the mount slewed between surfaces
    expect(h.frames.some((x) => x.projector.slewing && !x.projector.shutterOpen)).toBe(true)
    h.sim.stop()
  })

  it('turns off movement and the shutter delay when switching to fixed projection', () => {
    const h = harness()
    h.sim.send({ type: 'projection.pin', surfaceId: 'P1' })
    vi.advanceTimersByTime(150)
    expect(h.last().projector.slewing).toBe(true)

    const fixed = createDefaultKitchen()
    const resolution = fixed.projector.resolution
    const corners = initialRasterQuad(resolution, 1)
    fixed.rasterMappings = ['P1', 'U3'].map((surfaceId) => ({ surfaceId, resolution, corners }))
    h.sim.send({ type: 'config.update', config: fixed })
    vi.advanceTimersByTime(35)
    expect(h.last().projector).toMatchObject({ ...fixed.projector.fixedAim, surfaceId: 'P1', slewing: false, shutterOpen: true, prewarpPixels: corners })
    h.sim.send({ type: 'projection.pin', surfaceId: 'U3' })
    vi.advanceTimersByTime(35)
    expect(h.last().projector).toMatchObject({ ...fixed.projector.fixedAim, surfaceId: 'U3', slewing: false, shutterOpen: true })

    h.sim.send({ type: 'projection.rasterMappings', mappings: fixed.rasterMappings.slice(0, 1) })
    vi.advanceTimersByTime(35)
    expect(h.last().selection.pinnedId).toBeNull()
    expect(h.last().projector.surfaceId).not.toBe('U3')
    h.sim.stop()
  })

  it('derives live fixed projection from saved corners even with stale motor telemetry', () => {
    const h = harness()
    h.sim.send({ type: 'projection.pin', surfaceId: 'P1' })
    vi.advanceTimersByTime(150)
    const motorFrame = h.last()
    expect(motorFrame.projector.slewing).toBe(true)

    const deriver = new FrameDeriver()
    const fixed = createDefaultKitchen()
    const resolution = fixed.projector.resolution
    const corners = initialRasterQuad(resolution, 1)
    deriver.setConfig(fixed)
    deriver.setRasterMappings([{ surfaceId: 'U3', resolution, corners }])
    deriver.pinFixedSurface('U3')
    const frame = deriver.complete(motorFrame)
    expect(frame.selection.activeId).toBe('U3')
    expect(frame.projector).toMatchObject({ ...fixed.projector.fixedAim, surfaceId: 'U3', slewing: false, shutterOpen: true, prewarpPixels: corners })
    expect(frame.proximity.find((p) => p.surfaceId === 'P1')?.reason).toBe('unmapped')
    h.sim.stop()
  })

  it('camera fault: track coasts then drops, projection holds', () => {
    const h = harness()
    h.sim.send({ type: 'sim.setTarget', target: { x: 1.05, y: 0.86 } })
    vi.advanceTimersByTime(5000)
    h.sim.send({ type: 'sim.fault', fault: 'camera', active: true })
    vi.advanceTimersByTime(300)
    expect(h.last().track.status).toBe('coasting')
    vi.advanceTimersByTime(2000)
    expect(h.last().track.status).toBe('lost')
    expect(h.last().selection.activeId).toBe('U2')
    expect(h.last().health.camera.state).toBe('offline')
    expect(h.events.some((e) => e.source === 'camera' && e.level === 'error')).toBe(true)
    h.sim.send({ type: 'sim.fault', fault: 'camera', active: false })
    vi.advanceTimersByTime(1000)
    expect(h.last().track.status).toBe('confirmed')
    h.sim.stop()
  })

  it('estimates body facing from pose and follows a turn', () => {
    const h = harness()
    h.sim.send({ type: 'sim.teleport', position: { x: 2.0, y: 1.6 } })
    vi.advanceTimersByTime(3000)
    const errDeg = () => {
      const f = h.last()
      return Math.abs(Math.atan2(Math.sin(f.track.heading! - f.truth!.heading), Math.cos(f.track.heading! - f.truth!.heading))) * (180 / Math.PI)
    }
    expect(h.last().track.headingSource).toBe('pose')
    expect(errDeg()).toBeLessThan(30)
    h.sim.send({ type: 'sim.turn', delta: Math.PI / 2 })
    vi.advanceTimersByTime(2500)
    expect(errDeg()).toBeLessThan(30)
  })

  it('turning toward a different door moves the projection there', () => {
    const h = harness()
    // stand out from the back-left corner (clear of the 45° corner door), then face each run in turn
    const P = 1.1
    h.sim.send({ type: 'sim.teleport', position: { x: P, y: P } })
    vi.advanceTimersByTime(2500)
    const faceToward = (x: number, y: number) => {
      const t = h.last().truth!
      const want = Math.atan2(y - t.position.y, x - t.position.x)
      h.sim.send({ type: 'sim.turn', delta: Math.atan2(Math.sin(want - t.heading), Math.cos(want - t.heading)) })
      vi.advanceTimersByTime(3500)
      return h.last().selection.activeId
    }
    // equidistant from U2 on the back wall and U5 on the left wall
    expect(faceToward(0, P)).toBe('U5') // look at the left wall
    expect(faceToward(P, 0)).toBe('U2') // look at the back wall
    expect(faceToward(0, P)).toBe('U5')
  })

  it('inference overload halves the frame rate', () => {
    const h = harness()
    h.sim.send({ type: 'sim.fault', fault: 'inference-overload', active: true })
    vi.advanceTimersByTime(3000)
    expect(h.last().health.camera.fps).toBeLessThanOrEqual(16)
    expect(h.last().health.camera.state).toBe('degraded')
    h.sim.stop()
  })

  it('keeps recipe playback in sync for manual controls', () => {
    const h = harness()
    h.sim.send({ type: 'recipe.next' })
    h.sim.send({ type: 'recipe.next' })
    h.sim.send({ type: 'recipe.repeat' })
    h.sim.send({ type: 'recipe.repeat' })
    h.sim.send({ type: 'recipe.previous' })
    expect(h.recipes.map(({ phase, stepIndex, repeatId }) => [phase, stepIndex, repeatId])).toEqual([
      ['gather', 0, undefined], ['cook', 0, undefined], ['cook', 1, undefined], ['cook', 1, 1], ['cook', 1, 2], ['cook', 0, undefined],
    ])
    h.sim.stop()
  })

  it('starts each recipe by gathering ingredients, and steps back to it from step one', () => {
    const h = harness()
    const at = () => { const r = h.recipes.at(-1)!; return [r.phase, r.stepIndex] }
    expect(at()).toEqual(['gather', 0])
    h.sim.send({ type: 'recipe.previous' })
    expect(at()).toEqual(['gather', 0])
    h.sim.send({ type: 'recipe.next' })
    expect(at()).toEqual(['cook', 0])
    h.sim.send({ type: 'recipe.previous' })
    expect(at()).toEqual(['gather', 0])
    h.sim.send({ type: 'recipe.setStep', stepIndex: 3 })
    expect(at()).toEqual(['cook', 3])
    h.sim.send({ type: 'recipe.gather' })
    expect(at()).toEqual(['gather', 0])
    h.sim.send({ type: 'recipe.setStep', stepIndex: 2 })
    h.sim.send({ type: 'recipe.load', recipe: { id: 'tea', title: 'Tea', steps: [{ index: 0, instruction: 'Steep.', ingredients: [] }] } })
    expect(at()).toEqual(['gather', 0])
    h.sim.stop()
  })

  it('voice commands execute against inventory, recipe and lights', async () => {
    const h = harness()
    h.sim.send({ type: 'sim.setTarget', target: { x: 1.05, y: 1.2 } })
    vi.advanceTimersByTime(4000)
    const before = (await h.repo.list()).find((i) => i.name === 'Jasmine rice')!.quantity
    h.sim.send({ type: 'voice.utterance', transcript: 'used 200 grams of jasmine rice' })
    h.sim.send({ type: 'voice.utterance', transcript: 'where is the cumin' })
    h.sim.send({ type: 'voice.utterance', transcript: 'next step' })
    h.sim.send({ type: 'voice.utterance', transcript: 'dim the lights to 20 percent' })
    h.sim.send({ type: 'voice.utterance', transcript: 'sing me a song' })
    await vi.advanceTimersByTimeAsync(100)
    const after = (await h.repo.list()).find((i) => i.name === 'Jasmine rice')!.quantity
    expect(after).toBeCloseTo(before - 0.2, 6)
    expect(h.voice.map((v) => v.status)).toEqual(['executed', 'executed', 'executed', 'executed', 'rejected'])
    expect(h.last().selection.highlightId).toBe('U3')
    expect(h.last().health.hue.brightness).toBeCloseTo(0.2)
    expect(h.invChanged()).toBeGreaterThan(0)
    h.sim.stop()
  })
})

describe('intent parser', () => {
  it.each([
    ['next step', 'recipe.next'],
    ['go to step three', 'recipe.goto'],
    ['show the ingredients', 'recipe.gather'],
    ['what do i need', 'recipe.gather'],
    ["where's the smoked paprika", 'inventory.locate'],
    ['add two cans of chickpeas to P1', 'inventory.add'],
    ["we're out of olive oil", 'inventory.use'],
    ['project on u4', 'projection.pin'],
    ['follow me', 'projection.release'],
    ['turn off the lights', 'lights.set'],
    ['make me a sandwich', 'unknown'],
  ])('%s → %s', (u, intent) => {
    expect(parseUtterance(u).name).toBe(intent)
  })
  it('extracts amounts and units', () => {
    expect(parseUtterance('add two cans of chickpeas to P1').slots).toEqual({ item: 'chickpeas', qty: 2, unit: 'pcs', location: 'P1' })
    expect(parseUtterance('used 200 grams of jasmine rice').slots).toEqual({ item: 'jasmine rice', qty: 200, unit: 'g' })
  })
})
