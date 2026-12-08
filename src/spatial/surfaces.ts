import type { Box3, Quad, Vec2, Vec3 } from '../contracts/geometry'
import type { ApplianceSpec, CabinetSpec, CountertopSpec, DoorSpec, KitchenConfig, WallId } from '../contracts/kitchen'
import { add3, cross3, scale3, v2, v3 } from './vec'

type Mounted = Pick<CabinetSpec, 'wall' | 'offset' | 'width' | 'depth' | 'elevation' | 'height'>

/** Outward normal of a wall (pointing into the room). */
export function wallNormal(wall: WallId): Vec3 {
  switch (wall) {
    case 'back':
      return v3(0, 1, 0)
    case 'left':
      return v3(1, 0, 0)
    case 'right':
      return v3(-1, 0, 0)
  }
}

/** Axis-aligned box occupied by a wall-mounted element. */
export function mountedBox(m: Mounted, roomWidth: number): Box3 {
  const z0 = m.elevation
  const z1 = m.elevation + m.height
  switch (m.wall) {
    case 'back':
      return { min: v3(m.offset, 0, z0), max: v3(m.offset + m.width, m.depth, z1) }
    case 'left':
      return { min: v3(0, m.offset, z0), max: v3(m.depth, m.offset + m.width, z1) }
    case 'right':
      return { min: v3(roomWidth - m.depth, m.offset, z0), max: v3(roomWidth, m.offset + m.width, z1) }
  }
}

export const cabinetBox = (c: CabinetSpec, cfg: KitchenConfig) => mountedBox(c, cfg.room.width)
export const applianceBox = (a: ApplianceSpec, cfg: KitchenConfig) => mountedBox(a, cfg.room.width)
export const countertopBox = (c: CountertopSpec, cfg: KitchenConfig) =>
  mountedBox({ ...c, elevation: c.height - c.thickness, height: c.thickness }, cfg.room.width)

/** Door details with defaults: one flat matte door, no handles in the way. */
export function doorOf(c: Pick<CabinetSpec, 'door' | 'width'>): DoorSpec {
  return {
    count: c.width > 0.62 ? 2 : 1,
    style: 'slab',
    railM: 0.065,
    gapM: 0.003,
    handle: 'none',
    handleClearM: 0.06,
    color: '#e9e4da',
    reflectance: 0.7,
    gloss: false,
    ...c.door,
  }
}

/** Whether a cabinet can carry projected content (flag set and a solid door). */
export function canProject(c: CabinetSpec): boolean {
  const st = doorOf(c).style
  return c.projectable && st !== 'glass' && st !== 'open'
}

/**
 * Insets of the usable content area from the band edges (metres), from the
 * surface margin, a shaker frame and the handle keep-out.
 */
export function contentInsets(c: CabinetSpec, margin: number): { l: number; r: number; b: number; t: number } {
  const d = doorOf(c)
  const bandBottom = c.projectionBand?.bottom ?? c.elevation
  const bandTop = c.projectionBand?.top ?? c.elevation + c.height
  const h = bandTop - bandBottom
  const doorBottom = c.elevation
  const doorTop = c.elevation + c.height
  // an edge feature only matters if it reaches into the band
  const reachB = (depth: number) => Math.max(0, doorBottom + depth - bandBottom)
  const reachT = (depth: number) => Math.max(0, bandTop - (doorTop - depth))
  const ins = { l: margin * c.width, r: margin * c.width, b: margin * h, t: margin * h }
  if (d.style === 'shaker') {
    ins.l = Math.max(ins.l, d.railM)
    ins.r = Math.max(ins.r, d.railM)
    ins.b = Math.max(ins.b, reachB(d.railM))
    ins.t = Math.max(ins.t, reachT(d.railM))
  }
  if (d.handle === 'left') ins.l = Math.max(ins.l, d.handleClearM)
  if (d.handle === 'right') ins.r = Math.max(ins.r, d.handleClearM)
  if (d.handle === 'bottom') ins.b = Math.max(ins.b, reachB(d.handleClearM))
  if (d.handle === 'top') ins.t = Math.max(ins.t, reachT(d.handleClearM))
  // never collapse the content area entirely
  const maxU = c.width * 0.45
  const maxV = h * 0.45
  return { l: Math.min(ins.l, maxU), r: Math.min(ins.r, maxU), b: Math.min(ins.b, maxV), t: Math.min(ins.t, maxV) }
}

/** The projectable door face of a cabinet, as a planar rectangle. */
export interface SurfaceFace {
  id: string
  label: string
  center: Vec3
  normal: Vec3
  /** Unit vector along the face width, viewer's right when facing it. */
  uAxis: Vec3
  /** Unit vector up the face. */
  vAxis: Vec3
  width: number
  height: number
  /** Usable content rectangle after margins, TL TR BR BL. */
  content: Quad<Vec3>
  contentWidth: number
  contentHeight: number
  /** Centre of the nominal content rectangle relative to `center`, along (u, v). */
  contentOffset: Vec2
  /** Floor projection of the face (the segment distances are measured to). */
  floorA: Vec2
  floorB: Vec2
}

export function surfaceFace(c: CabinetSpec, cfg: KitchenConfig): SurfaceFace {
  const box = cabinetBox(c, cfg)
  const normal = wallNormal(c.wall)
  const up = v3(0, 0, 1)
  // right = cross(up, forward) in the left-handed kitchen frame; forward = -normal
  const uAxis = cross3(up, scale3(normal, -1))
  const bandBottom = c.projectionBand?.bottom ?? c.elevation
  const bandTop = c.projectionBand?.top ?? c.elevation + c.height
  const faceHeight = bandTop - bandBottom
  const zMid = (bandBottom + bandTop) / 2
  let center: Vec3
  switch (c.wall) {
    case 'back':
      center = v3(c.offset + c.width / 2, box.max.y, zMid)
      break
    case 'left':
      center = v3(box.max.x, c.offset + c.width / 2, zMid)
      break
    case 'right':
      center = v3(box.min.x, c.offset + c.width / 2, zMid)
      break
  }
  const ins = contentInsets(c, cfg.surfaceMargin)
  const cw = c.width - ins.l - ins.r
  const ch = faceHeight - ins.b - ins.t
  const ou = (ins.l - ins.r) / 2
  const ov = (ins.b - ins.t) / 2
  // operator fine-correction from projector-to-surface calibration (metres on the door plane)
  const warp = cfg.surfaceWarps.find((w) => w.surfaceId === c.id)?.corners
  const order = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ]
  const corner = (su: number, sv: number) => {
    const k = order.findIndex(([a, b]) => a === su && b === sv)
    const du = warp?.[k]?.x ?? 0
    const dv = warp?.[k]?.y ?? 0
    return add3(center, add3(scale3(uAxis, ou + (su * cw) / 2 + du), scale3(up, ov + (sv * ch) / 2 + dv)))
  }
  const a = add3(center, scale3(uAxis, -c.width / 2))
  const b = add3(center, scale3(uAxis, c.width / 2))
  return {
    id: c.id,
    label: c.label,
    center,
    normal,
    uAxis,
    vAxis: up,
    width: c.width,
    height: faceHeight,
    content: [corner(-1, 1), corner(1, 1), corner(1, -1), corner(-1, -1)],
    contentWidth: cw,
    contentHeight: ch,
    contentOffset: v2(ou, ov),
    floorA: v2(a.x, a.y),
    floorB: v2(b.x, b.y),
  }
}

export function projectableSurfaces(cfg: KitchenConfig): SurfaceFace[] {
  return cfg.cabinets.filter(canProject).map((c) => surfaceFace(c, cfg))
}

/** Floor footprints of everything that stands on the floor, as 2D rectangles. */
export function floorObstacles(cfg: KitchenConfig): { min: Vec2; max: Vec2 }[] {
  const boxes: Box3[] = [
    ...cfg.cabinets.filter((c) => c.elevation < 0.3).map((c) => cabinetBox(c, cfg)),
    ...cfg.appliances.filter((a) => a.elevation < 0.3).map((a) => applianceBox(a, cfg)),
    ...cfg.countertops.map((c) => countertopBox(c, cfg)),
  ]
  return boxes.map((b) => ({ min: v2(b.min.x, b.min.y), max: v2(b.max.x, b.max.y) }))
}

/**
 * Push a floor point out of walls and floor-standing obstacles, keeping a body
 * radius of clearance. Used by the simulator and by the drag handle.
 */
export function constrainToWalkable(p: Vec2, cfg: KitchenConfig, clearance = 0.22): Vec2 {
  let x = Math.min(cfg.room.width - clearance, Math.max(clearance, p.x))
  let y = Math.min(cfg.room.depth - clearance, Math.max(clearance, p.y))
  for (let pass = 0; pass < 2; pass++) {
    for (const o of floorObstacles(cfg)) {
      const x0 = o.min.x - clearance
      const x1 = o.max.x + clearance
      const y0 = o.min.y - clearance
      const y1 = o.max.y + clearance
      if (x > x0 && x < x1 && y > y0 && y < y1) {
        // exit through the nearest edge that is still inside the room
        const options = [
          { d: x - x0, nx: x0, ny: y },
          { d: x1 - x, nx: x1, ny: y },
          { d: y - y0, nx: x, ny: y0 },
          { d: y1 - y, nx: x, ny: y1 },
        ]
          .filter((c) => c.nx >= clearance && c.nx <= cfg.room.width - clearance && c.ny >= clearance && c.ny <= cfg.room.depth - clearance)
          .sort((a, b) => a.d - b.d)
        if (options[0]) {
          x = options[0].nx
          y = options[0].ny
        }
      }
    }
  }
  return v2(x, y)
}
