import type { Box3, Vec2, Vec3 } from '../contracts/geometry'
import type { KitchenConfig } from '../contracts/kitchen'
import type { ProximityEntry } from '../contracts/telemetry'
import { footprintEdges, segmentHitsPrism, type FootprintEdge } from './footprint'
import { aimImageCenter } from './projector'
import { applianceBox, cabinetAngle, cabinetBox, cabinetFootprint, countertopBox, type SurfaceFace } from './surfaces'
import { add3, closestOnSegment, deg, dist2, dot3, len3, lerp3, norm3, scale3, sub3, v3 } from './vec'

/** Projector incidence on each face is static geometry; cache it per config. */
export function incidenceDeg(cfg: KitchenConfig, face: SurfaceFace): number {
  const toProj = norm3(sub3(cfg.projector.position, face.center))
  return deg(Math.acos(Math.min(1, Math.max(-1, dot3(toProj, face.normal)))))
}

export function withinMountLimits(cfg: KitchenConfig, face: SurfaceFace): boolean {
  const { panDeg, tiltDeg } = aimImageCenter(cfg.projector, face.center)
  const [p0, p1] = cfg.projector.panLimitDeg
  const [t0, t1] = cfg.projector.tiltLimitDeg
  return panDeg >= p0 && panDeg <= p1 && tiltDeg >= t0 && tiltDeg <= t1
}

/** Eye height as a fraction of standing height (anthropometric average). */
export const EYE_HEIGHT_RATIO = 0.93
/** With sightline = exclude, a door is dropped when less than this fraction of its content is visible. */
export const MIN_VISIBLE_FRACTION = 0.5
/** With bodyShadow = exclude, a door is dropped when at least this fraction of its content is shadowed. */
export const MAX_SHADOW_FRACTION = 0.4

/** Centre of a face's content rectangle. */
export function contentCenter(f: SurfaceFace): Vec3 {
  return lerp3(f.content[0], f.content[2], 0.5)
}

/** Points that stand for the content in visibility tests: centre + corners pulled 15 % inward. */
function contentSamples(f: SurfaceFace): Vec3[] {
  const c = contentCenter(f)
  return [c, ...f.content.map((k) => lerp3(k, c, 0.15))]
}

interface Scene {
  occluders: { id: string; box: Box3; edges?: FootprintEdge[] }[]
  samples: Map<string, Vec3[]>
  incidence: Map<string, number>
  mountOk: Map<string, boolean>
}

// static geometry per (config, faces); the zone map calls computeProximity thousands of times per config
const sceneCache = new WeakMap<KitchenConfig, WeakMap<SurfaceFace[], Scene>>()

function sceneOf(cfg: KitchenConfig, faces: SurfaceFace[]): Scene {
  let byFaces = sceneCache.get(cfg)
  if (!byFaces) sceneCache.set(cfg, (byFaces = new WeakMap()))
  let s = byFaces.get(faces)
  if (s) return s
  // shrink by 1 mm so rays that graze a neighbour's flush front do not count as blocked
  const e = v3(1e-3, 1e-3, 1e-3)
  const shrink = (b: Box3): Box3 => ({ min: add3(b.min, e), max: sub3(b.max, e) })
  s = {
    occluders: [
      ...cfg.cabinets.map((c) => ({
        id: c.id,
        box: shrink(cabinetBox(c, cfg)),
        edges: cabinetAngle(c) ? footprintEdges(cabinetFootprint(c, cfg.room.width)) : undefined,
      })),
      ...cfg.appliances.map((a) => ({ id: a.id, box: shrink(applianceBox(a, cfg)) })),
      ...cfg.countertops.map((c) => ({ id: c.id, box: shrink(countertopBox(c, cfg)) })),
    ],
    samples: new Map(faces.map((f) => [f.id, contentSamples(f)])),
    incidence: new Map(faces.map((f) => [f.id, incidenceDeg(cfg, f)])),
    mountOk: new Map(faces.map((f) => [f.id, withinMountLimits(cfg, f)])),
  }
  byFaces.set(faces, s)
  return s
}

/** Whether segment a→b passes through the box (slab test, endpoints excluded). Allocation-free: hot path. */
export function segmentHitsBox(a: Vec3, b: Vec3, box: Box3): boolean {
  let t0 = 1e-4
  let t1 = 1 - 1e-4
  for (let k = 0; k < 3; k++) {
    const ak = k === 0 ? a.x : k === 1 ? a.y : a.z
    const dk = (k === 0 ? b.x : k === 1 ? b.y : b.z) - ak
    const lo = k === 0 ? box.min.x : k === 1 ? box.min.y : box.min.z
    const hi = k === 0 ? box.max.x : k === 1 ? box.max.y : box.max.z
    if (Math.abs(dk) < 1e-12) {
      if (ak <= lo || ak >= hi) return false
      continue
    }
    let ta = (lo - ak) / dk
    let tb = (hi - ak) / dk
    if (ta > tb) {
      const t = ta
      ta = tb
      tb = t
    }
    if (ta > t0) t0 = ta
    if (tb < t1) t1 = tb
    if (t0 >= t1) return false
  }
  return true
}

/** Whether segment a→b passes through a vertical cylinder standing on the floor (the operator's body). */
export function segmentHitsCylinder(a: Vec3, b: Vec3, c: Vec2, r: number, height: number): boolean {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const fx = a.x - c.x
  const fy = a.y - c.y
  const A = dx * dx + dy * dy
  const C = fx * fx + fy * fy - r * r
  let lo = 1e-4
  let hi = 1 - 1e-4
  if (A < 1e-12) {
    if (C > 0) return false
  } else {
    const B = 2 * (fx * dx + fy * dy)
    const disc = B * B - 4 * A * C
    if (disc <= 0) return false
    const sq = Math.sqrt(disc)
    lo = Math.max(lo, (-B - sq) / (2 * A))
    hi = Math.min(hi, (-B + sq) / (2 * A))
    if (lo >= hi) return false
  }
  // z is linear in t: the segment is inside the body if its z range over [lo, hi] meets [0, height]
  const z0 = a.z + (b.z - a.z) * lo
  const z1 = a.z + (b.z - a.z) * hi
  return Math.min(z0, z1) <= height && Math.max(z0, z1) >= 0
}

/**
 * Facing penalty with a comfort cone: 0 inside `coneDeg` (a glance), then
 * rising to the plain 1 − cos penalty at 90° (head fully turned) and 2 straight
 * behind. Angles between the cone and 90° are stretched onto 0–90°.
 */
export function comfortPenalty(gazeDeg: number, coneDeg: number): number {
  const cone = Math.min(Math.max(0, coneDeg), 89)
  const g = gazeDeg >= 90 ? gazeDeg : (90 * Math.max(0, gazeDeg - cone)) / (90 - cone)
  return 1 - Math.cos((g * Math.PI) / 180)
}

export interface ProximityContext {
  /** Surfaces holding an ingredient of the current recipe step (taskHint rule). */
  taskSurfaceIds?: readonly string[]
}

/**
 * Distance and eligibility of every projectable surface for an operator at `p`.
 *
 * Base rule: horizontal distance to the floor projection of the door, plus a
 * facing penalty when the operator's body facing is known (scaled by its
 * confidence; beyond maxGazeAngleDeg the surface is excluded only when the
 * estimate is confident).
 *
 * Visibility rules, each switchable in SelectionParams (all off = base rule):
 *  - apparentSize: rank by eye → content distance ÷ √cos θ, so a door seen
 *    edge-on (the adjacent run in a corner) or from right underneath loses.
 *  - gazeToContent: facing measured to the content centre, with a comfort cone.
 *  - sightline: cabinets/appliances between the eyes and the content.
 *  - bodyShadow: the operator's own body between the projector and the content.
 *  - walkingFallback: a faded heading still breaks ties at a small fixed weight.
 *  - taskHint: doors holding the current step's ingredients get a bonus.
 */
export function computeProximity(
  cfg: KitchenConfig,
  faces: SurfaceFace[],
  p: Vec2 | null,
  heading: number | null = null,
  headingConfidence = 1,
  ctx: ProximityContext = {},
): ProximityEntry[] {
  const sel = cfg.selection
  const { maxDistanceM, maxViewAngleDeg, maxIncidenceDeg } = sel
  if (sel.useFacing === false) heading = null
  const maxGaze = sel.maxGazeAngleDeg ?? 110
  // weak pose estimates fade out: below 0.3 confidence facing has no effect, full effect from 0.75
  const trust = Math.min(1, Math.max(0, (headingConfidence - 0.3) / 0.45))
  let gazeW = (sel.gazeWeightM ?? 0.5) * trust
  if (sel.walkingFallback && heading !== null) gazeW = Math.max(gazeW, sel.walkingWeightM ?? 0.2)
  const canExclude = headingConfidence >= (sel.facingExcludeConfidence ?? 0.7)
  const hx = heading === null ? 0 : Math.cos(heading)
  const hy = heading === null ? 0 : Math.sin(heading)
  const sightMode = sel.sightline ?? 'off'
  const shadowMode = sel.bodyShadow ?? 'off'
  const occPen = sel.occlusionPenaltyM ?? 0.6
  const task = sel.taskHint ? new Set(ctx.taskSurfaceIds ?? []) : null
  const scene = sceneOf(cfg, faces)
  const bodyH = cfg.occupant?.heightM ?? 1.72
  const bodyR = (cfg.occupant?.shoulderWidthM ?? 0.4) / 2
  const eyeZ = bodyH * EYE_HEIGHT_RATIO

  return faces.map((f) => {
    const inc = scene.incidence.get(f.id) ?? incidenceDeg(cfg, f)
    if (!p) {
      return { surfaceId: f.id, distanceM: NaN, closest: f.floorA, viewAngleDeg: NaN, incidenceDeg: inc, gazeAngleDeg: NaN, scoreM: NaN, eligible: false, reason: 'no-track' }
    }
    const closest = closestOnSegment(p, f.floorA, f.floorB)
    const distanceM = dist2(p, closest)
    // bearing from the face centre to the operator vs. the face normal
    const toOp = norm3(v3(p.x - f.center.x, p.y - f.center.y, 0))
    const facing = dot3(toOp, f.normal)
    const viewAngleDeg = deg(Math.acos(Math.min(1, Math.max(-1, facing))))
    const cc = contentCenter(f)
    const eye = v3(p.x, p.y, eyeZ)

    // 1. apparent size: how far a head-on door would be to look this big
    const toEye = sub3(eye, cc)
    const d3 = len3(toEye)
    const cos3 = d3 > 1e-6 ? dot3(scale3(toEye, 1 / d3), f.normal) : 1
    const effDistanceM = d3 / Math.sqrt(Math.max(0.05, cos3))
    const rankDist = sel.apparentSize ? effDistanceM : distanceM

    // 2. facing
    let gazeAngleDeg = NaN
    let gazePen = 0
    if (heading !== null) {
      const tgt = sel.gazeToContent ? cc : closest
      const bx = tgt.x - p.x
      const by = tgt.y - p.y
      const bl = Math.hypot(bx, by)
      const gazeCos = bl > 1e-6 ? (hx * bx + hy * by) / bl : 1
      gazeAngleDeg = deg(Math.acos(Math.min(1, Math.max(-1, gazeCos))))
      gazePen = sel.gazeToContent ? comfortPenalty(gazeAngleDeg, sel.comfortConeDeg ?? 30) : 1 - gazeCos
    }

    let reason: ProximityEntry['reason'] = 'ok'
    if (facing <= 0) reason = 'behind'
    else if (rankDist > maxDistanceM) reason = 'too-far'
    else if (viewAngleDeg > maxViewAngleDeg) reason = 'oblique-view'
    else if (canExclude && gazeAngleDeg > maxGaze) reason = 'not-facing'
    else if (inc > maxIncidenceDeg || !(scene.mountOk.get(f.id) ?? withinMountLimits(cfg, f))) reason = 'oblique-throw'

    // ray tests only for surfaces still in the running: they cost far more than the rest
    const samples = scene.samples.get(f.id) ?? [cc]
    // 3a. sightline: eyes → content, against every other cabinet, appliance and counter
    let visibleFraction = 1
    let blockedBy: string | null = null
    if (sightMode !== 'off' && reason === 'ok') {
      let seen = 0
      for (const s of samples) {
        let hit: string | null = null
        for (const o of scene.occluders) {
          if (o.id !== f.id && segmentHitsBox(eye, s, o.box) && (!o.edges || segmentHitsPrism(eye, s, o.edges, o.box, 1e-3))) {
            hit = o.id
            break
          }
        }
        if (hit) blockedBy ??= hit
        else seen++
      }
      visibleFraction = seen / samples.length
    }
    // 3b. body shadow: projector → content, against the operator's body
    let shadowFraction = 0
    if (shadowMode !== 'off' && reason === 'ok') {
      let hit = 0
      for (const s of samples) if (segmentHitsCylinder(cfg.projector.position, s, p, bodyR, bodyH)) hit++
      shadowFraction = hit / samples.length
    }

    const taskBonusM = task?.has(f.id) ? (sel.taskBonusM ?? 0.15) : 0
    const scoreM =
      rankDist +
      gazeW * gazePen +
      (sightMode !== 'off' ? occPen * (1 - visibleFraction) : 0) +
      (shadowMode !== 'off' ? occPen * shadowFraction : 0) -
      taskBonusM

    if (reason === 'ok' && sightMode === 'exclude' && visibleFraction < MIN_VISIBLE_FRACTION) reason = 'occluded'
    else if (reason === 'ok' && shadowMode === 'exclude' && shadowFraction >= MAX_SHADOW_FRACTION) reason = 'shadowed'
    return {
      surfaceId: f.id,
      distanceM,
      closest,
      viewAngleDeg,
      incidenceDeg: inc,
      gazeAngleDeg,
      scoreM,
      effDistanceM,
      visibleFraction,
      blockedBy,
      shadowFraction,
      taskBonusM,
      eligible: reason === 'ok',
      reason,
    }
  })
}

/** Lowest-score eligible entry, or null. */
export function bestCandidate(entries: ProximityEntry[]): ProximityEntry | null {
  let best: ProximityEntry | null = null
  for (const e of entries) if (e.eligible && (!best || e.scoreM < best.scoreM)) best = e
  return best
}

/** Config with every visibility rule switched off: the original floor-distance + facing rule. */
export function withoutVisibilityRules(cfg: KitchenConfig): KitchenConfig {
  return {
    ...cfg,
    selection: { ...cfg.selection, apparentSize: false, gazeToContent: false, sightline: 'off', bodyShadow: 'off', walkingFallback: false, taskHint: false },
  }
}
