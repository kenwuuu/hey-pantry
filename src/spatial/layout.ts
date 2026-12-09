import type { Vec2, Vec3 } from '../contracts/geometry'
import type { CabinetSpec, KitchenConfig, WallId } from '../contracts/kitchen'
import { footprintsOverlap } from './footprint'
import { cabinetAngle, cabinetBox, cabinetFootprint } from './surfaces'
import { clamp, v3 } from './vec'

/**
 * Pure placement rules for the layout editor. Wall-mounted elements live in
 * (wall, offset along wall, elevation); devices live at a free 3D point
 * inside the room. Everything here is frame K, metres.
 */

export const WALLS: WallId[] = ['back', 'left', 'right']

export function wallLength(cfg: KitchenConfig, wall: WallId): number {
  return wall === 'back' ? cfg.room.width : cfg.room.depth
}

/** Coordinate of a floor point along a wall (the axis `offset` is measured on). */
export function alongWall(wall: WallId, p: Vec2): number {
  return wall === 'back' ? p.x : p.y
}

/** Perpendicular distance from a floor point to a wall. */
export function distToWall(cfg: KitchenConfig, wall: WallId, p: Vec2): number {
  return wall === 'back' ? p.y : wall === 'left' ? p.x : cfg.room.width - p.x
}

export const SNAP_M = 0.04

/**
 * Where a cabinet lands when dragged so that the pointer is at floor point `p`.
 * `grab` is where along the cabinet (0..width) the user grabbed it.
 *
 *  - The cabinet stays on its wall unless the pointer is clearly nearer
 *    another wall (0.15 m hysteresis), so a drag along a run never jumps.
 *  - Its edges snap to the edges of other cabinets on the same wall and to
 *    the wall ends within SNAP_M; otherwise the offset is rounded to 1 cm.
 */
export function placeCabinet(
  cfg: KitchenConfig,
  c: CabinetSpec,
  p: Vec2,
  grab: number,
): { wall: WallId; offset: number; snappedTo: string | null } {
  let wall = c.wall
  const here = distToWall(cfg, wall, p)
  let nearest = wall
  let nearestD = here
  for (const w of WALLS) {
    const d = distToWall(cfg, w, p)
    if (d < nearestD) {
      nearest = w
      nearestD = d
    }
  }
  if (nearest !== wall && nearestD < here - 0.15) {
    wall = nearest
    grab = c.width / 2
  }
  const len = wallLength(cfg, wall)
  const maxOff = Math.max(0, len - c.width)
  let offset = clamp(alongWall(wall, p) - grab, 0, maxOff)

  // snap candidates: [our offset that would align, label]
  const cands: [number, string][] = [
    [0, 'wall end'],
    [maxOff, 'wall end'],
  ]
  for (const o of cfg.cabinets) {
    if (o.id === c.id || o.wall !== wall) continue
    const zOverlap = Math.min(o.elevation + o.height, c.elevation + c.height) - Math.max(o.elevation, c.elevation)
    // align with cabinets in the same band (side by side) or directly above/below (stacked runs)
    cands.push([o.offset + o.width, o.id], [o.offset - c.width, o.id])
    if (zOverlap <= 0) cands.push([o.offset, o.id], [o.offset + o.width - c.width, o.id])
  }
  let snappedTo: string | null = null
  let best = SNAP_M
  for (const [o, label] of cands) {
    const d = Math.abs(o - offset)
    if (d < best && o >= -1e-9 && o <= maxOff + 1e-9) {
      best = d
      offset = o
      snappedTo = label
    }
  }
  if (!snappedTo) offset = Math.round(offset * 100) / 100
  return { wall, offset: clamp(offset, 0, maxOff), snappedTo }
}

/** Elevation after a vertical drag, rounded to 1 cm and kept inside the room. */
export function placeElevation(cfg: KitchenConfig, c: Pick<CabinetSpec, 'height'>, z: number): number {
  return clamp(Math.round(z * 100) / 100, 0, Math.max(0, cfg.room.height - c.height))
}

/** A device (camera, projector, aim point) moved to `p`, kept inside the room, 1 cm grid. */
export function placeDevice(cfg: KitchenConfig, p: Vec3, margin = 0.05): Vec3 {
  const r = (x: number) => Math.round(x * 100) / 100
  return v3(
    clamp(r(p.x), margin, cfg.room.width - margin),
    clamp(r(p.y), margin, cfg.room.depth - margin),
    clamp(r(p.z), 0, cfg.room.height - margin),
  )
}

/** Cabinets that intersect another cabinet (a few mm of contact is allowed). */
export function overlappingCabinets(cfg: KitchenConfig): Set<string> {
  const eps = 0.005
  const boxes = cfg.cabinets.map((c) => ({ c, b: cabinetBox(c, cfg), angle: cabinetAngle(c) }))
  const out = new Set<string>()
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].b
      const b = boxes[j].b
      if (
        a.min.x < b.max.x - eps && b.min.x < a.max.x - eps &&
        a.min.y < b.max.y - eps && b.min.y < a.max.y - eps &&
        a.min.z < b.max.z - eps && b.min.z < a.max.z - eps &&
        (!(boxes[i].angle || boxes[j].angle) || footprintsOverlap(
          cabinetFootprint(boxes[i].c, cfg.room.width), cabinetFootprint(boxes[j].c, cfg.room.width), eps,
        ))
      ) {
        out.add(boxes[i].c.id)
        out.add(boxes[j].c.id)
      }
    }
  }
  return out
}
