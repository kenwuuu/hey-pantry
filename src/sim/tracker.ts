import type { Mat3, Vec2 } from '../contracts/geometry'
import type { TrackingParams } from '../contracts/kitchen'
import type { Detection, TrackState } from '../contracts/telemetry'
import { pixelToFloor } from '../spatial/homography'
import { add2, len2, norm2, scale2, sub2, v2 } from '../spatial/vec'

export type TrackEvent = { type: 'acquired' | 'confirmed' | 'coasting' | 'lost'; id: number }

/**
 * Single-target floor tracker. Mirrors the backend's tracker so the same
 * behaviour can be reproduced in simulation:
 *   bbox bottom-centre → homography → foot offset → α-β filter.
 * Lifecycle: tentative (3 hits) → confirmed → coasting (miss) → lost.
 */
export class FloorTracker {
  private nextId = 1
  state: TrackState = FloorTracker.empty()
  private hits = 0

  static empty(): TrackState {
    return { id: null, status: 'lost', position: null, velocity: null, rawFloor: null, footPixel: null, confidence: 0, ageMs: 0, sinceLastDetectionMs: 0, heading: null, headingSource: null, headingConfidence: 0 }
  }

  /** Consecutive pose readings ~180° from the current heading (front/back flip candidates). */
  private flipVotes = 0

  reset() {
    this.state = FloorTracker.empty()
    this.hits = 0
    this.flipVotes = 0
  }

  /**
   * Facing filter. Pose yaw is preferred (people side-step and lean in while
   * working); walking direction fills in when pose is unavailable. A reading
   * that disagrees by >120° is treated as a front/back keypoint flip and is
   * only accepted after it persists, so one bad frame cannot spin the operator
   * round and move the projection.
   */
  private updateHeading(s: TrackState, det: Detection | null, dt: number) {
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
    const speed = s.velocity ? len2(s.velocity) : 0
    const pose = det?.facing && det.facing.confidence >= 0.3 ? det.facing : null
    if (pose) {
      if (s.heading === null) {
        s.heading = pose.yawRad
      } else {
        const d = wrap(pose.yawRad - s.heading)
        if (Math.abs(d) > (2 * Math.PI) / 3) {
          this.flipVotes++
          if (this.flipVotes >= 6) {
            s.heading = pose.yawRad
            this.flipVotes = 0
          }
        } else {
          this.flipVotes = 0
          s.heading = wrap(s.heading + d * Math.min(1, 0.45 * pose.confidence))
        }
      }
      s.headingSource = 'pose'
      s.headingConfidence = s.headingConfidence + (pose.confidence - s.headingConfidence) * 0.3
      return
    }
    if (speed > 0.3 && s.velocity) {
      const m = Math.atan2(s.velocity.y, s.velocity.x)
      s.heading = s.heading === null ? m : wrap(s.heading + wrap(m - s.heading) * Math.min(1, dt * 6))
      s.headingSource = 'motion'
      s.headingConfidence = Math.min(0.8, s.headingConfidence + dt * 2)
      return
    }
    if (s.heading !== null) {
      s.headingSource = 'held'
      s.headingConfidence *= Math.exp(-dt * 0.25)
    }
  }

  step(det: Detection | null, H: Mat3 | null, camPos: Vec2, p: TrackingParams, dtMs: number): TrackEvent[] {
    const ev: TrackEvent[] = []
    const s = { ...this.state }
    const dt = dtMs / 1000
    const usable = det && det.confidence >= p.minConfidence && H ? det : null

    if (usable && H) {
      const foot = usable.foot ?? { u: (usable.bbox.u0 + usable.bbox.u1) / 2, v: usable.bbox.v1 }
      const floor = pixelToFloor(H, foot)
      if (floor) {
        // the lowest silhouette point is the near edge of the body: push it away from the camera.
        // A pose keypoint between the ankles is already under the body's centre.
        const away = norm2(sub2(floor, camPos))
        const raw = usable.foot ? floor : add2(floor, scale2(away, p.footOffsetM))
        if (s.status === 'lost' || !s.position) {
          s.id = this.nextId++
          s.status = 'tentative'
          s.position = raw
          s.velocity = v2(0, 0)
          s.ageMs = 0
          this.hits = 1
          ev.push({ type: 'acquired', id: s.id })
        } else {
          const vel = s.velocity ?? v2(0, 0)
          const pred = add2(s.position, scale2(vel, dt))
          const r = sub2(raw, pred)
          s.position = add2(pred, scale2(r, p.alpha))
          s.velocity = dt > 0 ? add2(vel, scale2(r, p.beta / dt)) : vel
          s.ageMs += dtMs
          this.hits++
          if (s.status !== 'confirmed' && this.hits >= 3) {
            s.status = 'confirmed'
            ev.push({ type: 'confirmed', id: s.id! })
          }
        }
        s.rawFloor = raw
        s.footPixel = foot
        s.confidence = usable.confidence
        s.sinceLastDetectionMs = 0
        this.updateHeading(s, usable, dt)
        this.state = s
        return ev
      }
    }

    // miss
    if (s.status === 'lost') {
      this.state = { ...s, rawFloor: null, footPixel: null }
      return ev
    }
    s.sinceLastDetectionMs += dtMs
    s.ageMs += dtMs
    s.rawFloor = null
    s.footPixel = null
    if (s.status === 'tentative' || s.sinceLastDetectionMs > p.coastMs) {
      ev.push({ type: 'lost', id: s.id! })
      this.state = FloorTracker.empty()
      this.hits = 0
      return ev
    }
    if (s.status !== 'coasting') ev.push({ type: 'coasting', id: s.id! })
    s.status = 'coasting'
    // constant-velocity prediction with decay so a coasting track does not drift away
    const vel = scale2(s.velocity ?? v2(0, 0), Math.exp(-dt * 3))
    s.velocity = vel
    s.position = add2(s.position!, scale2(vel, dt))
    s.confidence *= Math.exp(-dt * 2)
    this.updateHeading(s, null, dt)
    this.state = s
    return ev
  }
}
