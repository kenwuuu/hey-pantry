import { PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'
import type { Mat3 } from '../contracts/geometry'
import type { Detection } from '../contracts/telemetry'
import { applyHomography } from '../spatial/homography'

/** Google's hosted pose model (lite, float16, ~5.8 MB); the browser caches it after the first load. */
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

// BlazePose landmark indices
const L_SHOULDER = 11
const R_SHOULDER = 12
const L_HIP = 23
const R_HIP = 24
const L_ANKLE = 27
const R_ANKLE = 28
const L_HEEL = 29
const R_HEEL = 30
const L_TOE = 31
const R_TOE = 32

export interface PoseSample {
  seq: number
  /** Detection in the configured camera resolution's pixel space, or null if nobody is in view. */
  det: Detection | null
  inferenceMs: number
}

const vis = (l: NormalizedLandmark | undefined) => l?.visibility ?? 0

/**
 * Turns one BlazePose result into the pipeline's Detection. Pixel space is the
 * configured camera resolution, the same space floor markers are clicked in.
 * Facing is resolved on the floor with the calibration itself (no camera
 * angles needed): the image's right and up directions at the feet are mapped
 * through the floor homography.
 */
export function poseToDetection(
  lm: NormalizedLandmark[],
  world: { x: number; y: number; z: number }[] | undefined,
  size: { width: number; height: number },
  H: Mat3 | null,
): Detection | null {
  if (lm.length < 33) return null
  const body = lm.filter((l) => vis(l) > 0.3)
  if (body.length < 8) return null
  const us = body.map((l) => l.x * size.width)
  const vs = body.map((l) => l.y * size.height)
  const bbox = { u0: Math.min(...us), v0: Math.min(...vs), u1: Math.max(...us), v1: Math.max(...vs) }

  // ground contact: between whichever feet are visible (heels, then ankles, then toes)
  const feet = [L_HEEL, R_HEEL, L_ANKLE, R_ANKLE, L_TOE, R_TOE].map((i) => lm[i]).filter((l) => vis(l) > 0.5)
  const footVis = Math.max(vis(lm[L_ANKLE]), vis(lm[R_ANKLE]), vis(lm[L_HEEL]), vis(lm[R_HEEL]))
  const foot = feet.length
    ? { u: feet.reduce((s, l) => s + l.x, 0) / feet.length * size.width, v: Math.max(...feet.map((l) => l.y)) * size.height }
    : null

  const core = [L_SHOULDER, R_SHOULDER, L_HIP, R_HIP].map((i) => vis(lm[i]))
  const confidence = Math.min(0.99, (core.reduce((a, b) => a + b, 0) / 4) * (0.5 + 0.5 * footVis))
  const visibleFraction = Math.min(1, body.length / 33 + (foot ? 0.2 : 0))

  let facing: Detection['facing'] = null
  const at = foot ?? { u: (bbox.u0 + bbox.u1) / 2, v: bbox.v1 }
  if (world && world.length >= 33 && H) {
    const L = world[L_SHOULDER]
    const R = world[R_SHOULDER]
    // body's left, in camera axes (x image-right, z away from camera); forward is that turned 90°
    const sx = L.x - R.x
    const sz = L.z - R.z
    const span = Math.hypot(sx, sz)
    const fx = sz / (span || 1)
    const fz = -sx / (span || 1)
    const f0 = applyHomography(H, { x: at.u, y: at.v })
    const fr = applyHomography(H, { x: at.u + 20, y: at.v })
    const fu = applyHomography(H, { x: at.u, y: at.v - 20 })
    if (f0 && fr && fu && span > 0.05) {
      const rx = fr.x - f0.x
      const ry = fr.y - f0.y
      const ax = fu.x - f0.x
      const ay = fu.y - f0.y
      const rn = Math.hypot(rx, ry) || 1
      const an = Math.hypot(ax, ay) || 1
      const dx = (fx * rx) / rn + (fz * ax) / an
      const dy = (fx * ry) / rn + (fz * ay) / an
      // shoulders side-on to the camera give a short, unreliable span
      const square = Math.min(1, span / 0.3)
      facing = { yawRad: Math.atan2(dy, dx), confidence: Math.min(0.95, square * (vis(lm[L_SHOULDER]) + vis(lm[R_SHOULDER])) / 2) }
    }
  }
  return { bbox, confidence, classLabel: 'person', visibleFraction, facing, foot }
}

/**
 * The browser's camera plus the pose model, running on the camera's own frame
 * clock. Keeps only the latest result; the pipeline polls it.
 */
export class WebcamPose {
  readonly video = document.createElement('video')
  stream: MediaStream | null = null
  private landmarker: PoseLandmarker | null = null
  private latest: PoseSample | null = null
  private seq = 0
  private running = false
  private frameTimes: number[] = []
  private lastVideoTime = -1
  private handle = 0
  getSize: () => { width: number; height: number } = () => ({ width: 1280, height: 720 })
  getHomography: () => Mat3 | null = () => null

  constructor() {
    this.video.muted = true
    this.video.playsInline = true
  }

  /** Asks for the camera, loads the model and starts detecting. Throws a readable Error on failure. */
  async start(onProgress: (stage: string) => void): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use a camera (needs a secure page: localhost or https).')
    onProgress('asking for camera access')
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
    } catch (e) {
      const name = e instanceof DOMException ? e.name : ''
      throw new Error(name === 'NotAllowedError' ? 'Camera access was blocked. Allow the camera for this page, then try again.'
        : name === 'NotFoundError' ? 'No camera found. Plug in a webcam, then try again.'
        : name === 'NotReadableError' ? 'The camera is in use by another app. Close it, then try again.'
        : 'Could not open the camera.')
    }
    this.video.srcObject = this.stream
    await this.video.play()
    onProgress('loading pose model')
    try {
      this.landmarker = await PoseLandmarker.createFromOptions({ wasmLoaderPath, wasmBinaryPath }, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numPoses: 1,
      })
    } catch {
      this.stop()
      throw new Error('Could not load the pose model. Check the internet connection for the first load, then try again.')
    }
    this.running = true
    this.loop()
  }

  private loop = () => {
    if (!this.running) return
    const v = this.video
    if (this.landmarker && v.readyState >= 2 && v.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = v.currentTime
      const t0 = performance.now()
      const res = this.landmarker.detectForVideo(v, t0)
      const inferenceMs = performance.now() - t0
      const lm = res.landmarks[0]
      const det = lm ? poseToDetection(lm, res.worldLandmarks[0], this.getSize(), this.getHomography()) : null
      this.latest = { seq: ++this.seq, det, inferenceMs }
      this.frameTimes.push(t0)
      while (this.frameTimes.length && this.frameTimes[0] < t0 - 1000) this.frameTimes.shift()
    }
    this.handle = 'requestVideoFrameCallback' in v
      ? (v as HTMLVideoElement & { requestVideoFrameCallback(cb: () => void): number }).requestVideoFrameCallback(this.loop)
      : requestAnimationFrame(this.loop)
  }

  take(): PoseSample | null {
    return this.latest
  }

  fps(): number {
    return this.frameTimes.length
  }

  stop() {
    this.running = false
    cancelAnimationFrame(this.handle)
    this.landmarker?.close()
    this.landmarker = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.video.srcObject = null
  }
}
