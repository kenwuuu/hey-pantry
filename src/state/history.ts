import type { TelemetryFrame } from '../contracts/telemetry'

/**
 * Fixed-capacity columnar ring buffer of per-frame scalars. Written at the
 * telemetry rate outside React; canvases read it on animation frames.
 */
export const HISTORY_CAPACITY = 2400 // ≈ 80 s at 30 Hz

const COLUMNS = ['t', 'estX', 'estY', 'rawX', 'rawY', 'truthX', 'truthY', 'fps', 'inferenceMs', 'pipelineMs', 'confidence', 'activeDist', 'lux', 'contrast'] as const
export type HistoryColumn = (typeof COLUMNS)[number]

class History {
  readonly cols: Record<HistoryColumn, Float64Array>
  /** Surface index active at each sample (−1 none), for colouring traces. */
  readonly surface = new Int16Array(HISTORY_CAPACITY)
  head = 0
  size = 0
  /** Bumped on every push; cheap change detection for canvases. */
  version = 0

  constructor() {
    this.cols = Object.fromEntries(COLUMNS.map((c) => [c, new Float64Array(HISTORY_CAPACITY).fill(NaN)])) as Record<HistoryColumn, Float64Array>
  }

  push(f: TelemetryFrame, surfaceIndex: number) {
    const i = this.head
    const c = this.cols
    c.t[i] = f.t
    c.estX[i] = f.track.position?.x ?? NaN
    c.estY[i] = f.track.position?.y ?? NaN
    c.rawX[i] = f.track.rawFloor?.x ?? NaN
    c.rawY[i] = f.track.rawFloor?.y ?? NaN
    c.truthX[i] = f.truth?.position.x ?? NaN
    c.truthY[i] = f.truth?.position.y ?? NaN
    c.fps[i] = f.health.camera.fps
    c.inferenceMs[i] = f.health.camera.inferenceMs
    c.pipelineMs[i] = f.health.camera.pipelineMs
    c.confidence[i] = f.track.position ? f.track.confidence : NaN
    c.activeDist[i] = f.proximity.find((p) => p.surfaceId === f.selection.activeId)?.distanceM ?? NaN
    c.lux[i] = f.health.hue.ambientLux
    c.contrast[i] = f.projector.contrastRatio
    this.surface[i] = surfaceIndex
    this.head = (i + 1) % HISTORY_CAPACITY
    this.size = Math.min(HISTORY_CAPACITY, this.size + 1)
    this.version++
  }

  /** Iterates samples oldest → newest within the last `windowMs`. */
  forEach(windowMs: number, fn: (i: number, t: number) => void) {
    if (!this.size) return
    const newest = (this.head - 1 + HISTORY_CAPACITY) % HISTORY_CAPACITY
    const tEnd = this.cols.t[newest]
    for (let k = this.size - 1; k >= 0; k--) {
      const i = (this.head - 1 - k + HISTORY_CAPACITY * 2) % HISTORY_CAPACITY
      const t = this.cols.t[i]
      if (t >= tEnd - windowMs) fn(i, t)
    }
  }

  latestT() {
    return this.size ? this.cols.t[(this.head - 1 + HISTORY_CAPACITY) % HISTORY_CAPACITY] : 0
  }

  clear() {
    this.head = 0
    this.size = 0
    this.version++
  }
}

export const history = new History()
