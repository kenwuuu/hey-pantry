import { describe, expect, it } from 'vitest'
import type { Mat3 } from '../contracts/geometry'
import { FloorTracker } from '../sim/tracker'
import { createDefaultKitchen } from '../config/defaultKitchen'
import { poseToDetection } from './webcamPose'

const size = { width: 1280, height: 720 }
// image → floor: 1 px = 1 cm; image right = floor +x, image up = floor +y (away from the camera)
const H: Mat3 = [0.01, 0, 0, 0, -0.01, 7.2, 0, 0, 1] as unknown as Mat3

/** 33 BlazePose landmarks for someone standing mid-frame, feet at v = 0.9. */
function body(shoulders: { L: [number, number]; R: [number, number] }, feetVisible = 0.95) {
  const lm = Array.from({ length: 33 }, (_, i) => ({ x: 0.5, y: 0.2 + (i / 33) * 0.6, z: 0, visibility: 0.9 }))
  for (const i of [27, 28, 29, 30, 31, 32]) lm[i] = { x: i % 2 ? 0.48 : 0.52, y: i >= 29 ? 0.9 : 0.88, z: 0, visibility: feetVisible }
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }))
  world[11] = { x: shoulders.L[0], y: -0.5, z: shoulders.L[1] }
  world[12] = { x: shoulders.R[0], y: -0.5, z: shoulders.R[1] }
  return { lm, world }
}

const deg = (r: number) => Math.round((r * 180) / Math.PI)
const run = (b: ReturnType<typeof body>) => poseToDetection(b.lm, b.world, size, H)!

describe('webcam pose → detection', () => {
  it('puts the ground point between the feet, at the lowest foot keypoint', () => {
    const { lm, world } = body({ L: [0.2, 0], R: [-0.2, 0] })
    const d = poseToDetection(lm, world, size, H)!
    expect(d.foot!.u).toBeCloseTo(640, 0)
    expect(d.foot!.v).toBeCloseTo(0.9 * 720, 6)
    expect(d.confidence).toBeGreaterThan(0.8)
  })

  it('turns shoulder direction into a floor heading through the calibration', () => {
    // facing the camera: their left shoulder is on the image's right
    expect(deg(run(body({ L: [0.2, 0], R: [-0.2, 0] })).facing!.yawRad)).toBe(-90)
    // back to the camera
    expect(deg(run(body({ L: [-0.2, 0], R: [0.2, 0] })).facing!.yawRad)).toBe(90)
    // facing image-right: left shoulder farther from the camera
    expect(deg(run(body({ L: [0, 0.2], R: [0, -0.2] })).facing!.yawRad)).toBe(0)
  })

  it('trusts facing less when the shoulders are side-on to the camera', () => {
    const square = run(body({ L: [0.2, 0], R: [-0.2, 0] })).facing!.confidence
    const narrow = run(body({ L: [0.04, 0], R: [-0.04, 0] })).facing!.confidence
    expect(narrow).toBeLessThan(square)
  })

  it('reports no ground point when the feet are hidden', () => {
    const { lm, world } = body({ L: [0.2, 0], R: [-0.2, 0] }, 0.1)
    expect(poseToDetection(lm, world, size, H)!.foot).toBeNull()
  })

  it('the tracker places a pose ground point as is, without the bounding-box offset', () => {
    const cfg = createDefaultKitchen()
    const { lm, world } = body({ L: [0.2, 0], R: [-0.2, 0] })
    const d = poseToDetection(lm, world, size, H)!
    const t = new FloorTracker()
    t.step(d, H, { x: 0, y: 0 }, cfg.tracking, 33)
    expect(t.state.rawFloor!.x).toBeCloseTo(6.4, 6)
    expect(t.state.rawFloor!.y).toBeCloseTo(7.2 - 6.48, 6)
  })
})
