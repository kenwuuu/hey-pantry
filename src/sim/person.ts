import type { Vec2 } from '../contracts/geometry'
import type { KitchenConfig } from '../contracts/kitchen'
import { constrainToWalkable, floorObstacles } from '../spatial/surfaces'
import { add2, clamp, dist2, len2, norm2, scale2, sub2, v2 } from '../spatial/vec'
import { rng, smoothNoise } from './noise'
import { SCENARIOS, type Scenario } from './scenarios'

/**
 * Simulated operator. Second-order kinematics toward a target with a speed
 * cap and braking, plus small postural sway while standing. Ground truth.
 */
export class SimPerson {
  position: Vec2
  velocity: Vec2 = v2(0, 0)
  heading = -Math.PI / 2
  /** Heading the person turns toward while standing (working at a counter). */
  faceHeading: number | null = null
  /** Turn rate commanded by keyboard, rad/s (positive = toward +Y from +X). */
  turnRate = 0
  target: Vec2 | null = null
  /** Velocity commanded by keyboard; overrides targets while non-zero. */
  manual: Vec2 = v2(0, 0)
  scenario: Scenario | null = null
  private waypointIndex = 0
  private dwellLeft = 0
  private rand = rng(7)
  /** Set from the config's occupant spec. */
  height = 1.72
  radius = 0.2
  maxSpeed = 1.15
  accel = 1.8

  constructor(start: Vec2) {
    this.position = start
  }

  setScenario(id: string | null) {
    this.scenario = SCENARIOS.find((s) => s.id === id) ?? null
    this.waypointIndex = 0
    this.dwellLeft = 0
    this.target = null
  }

  /** Waypoint label the scenario is currently heading to / dwelling at. */
  get scenarioNote(): string | null {
    const wp = this.scenario?.waypoints?.[this.waypointIndex]
    return wp ? wp.note : this.scenario?.wander ? 'wander' : null
  }

  step(dtMs: number, cfg: KitchenConfig) {
    const dt = dtMs / 1000
    this.advanceScenario(dtMs, cfg)

    let desired = v2(0, 0)
    if (len2(this.manual) > 0) {
      desired = scale2(norm2(this.manual), this.maxSpeed)
      this.target = null
    } else if (this.target) {
      const to = sub2(this.target, this.position)
      const d = len2(to)
      if (d < 0.02) {
        desired = v2(0, 0)
        if (len2(this.velocity) < 0.05 && !this.scenario) {
          this.target = null
          this.arrivedAt = true
        }
      } else {
        // brake so we arrive at rest: v = sqrt(2 a d)
        const speed = Math.min(this.maxSpeed, Math.sqrt(2 * this.accel * d) * 0.9)
        desired = scale2(norm2(to), speed)
      }
    }
    const dv = sub2(desired, this.velocity)
    const maxDv = this.accel * dt * (len2(desired) < len2(this.velocity) ? 1.6 : 1)
    const dvl = len2(dv)
    this.velocity = add2(this.velocity, dvl > maxDv ? scale2(dv, maxDv / dvl) : dv)
    const next = constrainToWalkable(add2(this.position, scale2(this.velocity, dt)), cfg, this.radius)
    // kill the velocity component that pushed into an obstacle
    if (dt > 0) this.velocity = scale2(sub2(next, this.position), 1 / dt)
    this.position = next
    const speed = len2(this.velocity)
    const turnToward = (h: number, rate: number) => {
      const dh = Math.atan2(Math.sin(h - this.heading), Math.cos(h - this.heading))
      this.heading += clamp(dh, -rate * dt, rate * dt)
      return Math.abs(dh) < 0.01
    }
    if (this.turnRate !== 0) {
      this.heading += this.turnRate * dt
      this.faceHeading = null
    } else if (speed > 0.25) {
      // walking: you look where you are going
      turnToward(Math.atan2(this.velocity.y, this.velocity.x), 6)
      this.faceHeading = null
    } else if (this.faceHeading !== null) {
      turnToward(this.faceHeading, 4)
    } else if (!this.scenario && this.target === null && speed < 0.05 && len2(this.manual) === 0 && this.arrivedAt) {
      // arrived at a clicked destination: turn to the counter in front of you
      this.faceHeading = this.headingToNearestCounter(cfg)
      this.arrivedAt = false
    }
    this.heading = Math.atan2(Math.sin(this.heading), Math.cos(this.heading))
  }

  private arrivedAt = false

  /** Rotate by `delta` radians (smoothly) and hold that facing. */
  turnBy(delta: number) {
    this.faceHeading = Math.atan2(Math.sin((this.faceHeading ?? this.heading) + delta), Math.cos((this.faceHeading ?? this.heading) + delta))
  }

  /** Facing toward the closest counter/appliance edge within reach, or null. */
  headingToNearestCounter(cfg: KitchenConfig, from: Vec2 = this.position): number | null {
    let best: Vec2 | null = null
    let bestD = 0.75
    for (const o of floorObstacles(cfg)) {
      const c = v2(clamp(from.x, o.min.x, o.max.x), clamp(from.y, o.min.y, o.max.y))
      const d = dist2(c, from)
      if (d < bestD && d > 1e-3) {
        bestD = d
        best = c
      }
    }
    return best ? Math.atan2(best.y - from.y, best.x - from.x) : null
  }

  /** Postural sway added to the reported (true) position — the person is never perfectly still. */
  sway(tMs: number): Vec2 {
    const s = tMs / 1000
    return v2(smoothNoise(11, s * 0.7) * 0.012, smoothNoise(12, s * 0.6) * 0.01)
  }

  private advanceScenario(dtMs: number, cfg: KitchenConfig) {
    const sc = this.scenario
    if (!sc || len2(this.manual) > 0) return
    const arrived = this.target && dist2(this.target, this.position) < 0.05 && len2(this.velocity) < 0.1
    if (this.target && !arrived) return
    if (this.target && arrived && this.dwellLeft <= 0) {
      this.dwellLeft = sc.waypoints?.[this.waypointIndex]?.dwellMs ?? 600 + this.rand() * 2400
      const face = sc.waypoints?.[this.waypointIndex]?.face
      this.faceHeading = face ? Math.atan2(face.y - this.position.y, face.x - this.position.x) : this.headingToNearestCounter(cfg)
      return
    }
    if (this.dwellLeft > 0) {
      this.dwellLeft -= dtMs
      if (this.dwellLeft > 0) return
      if (sc.waypoints) this.waypointIndex = (this.waypointIndex + 1) % sc.waypoints.length
    }
    if (sc.waypoints) {
      this.target = constrainToWalkable(sc.waypoints[this.waypointIndex].at, cfg, this.radius)
    } else {
      this.target = constrainToWalkable(v2(0.5 + this.rand() * (cfg.room.width - 1), 0.8 + this.rand() * (cfg.room.depth - 1.3)), cfg, this.radius)
    }
    this.dwellLeft = 0
  }
}
