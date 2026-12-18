import type { Box3, Quad, Vec2, Vec3 } from '../contracts/geometry'
import type { ApplianceSpec, CabinetSpec, CountertopSpec, DoorSpec, KitchenConfig, WallId } from '../contracts/kitchen'
import { footprintEdges, type FootprintEdge } from './footprint'
import { add3, cross3, dist2, dot2, lerp3, norm3, scale3, sub3, v2, v3 } from './vec'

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

export function locationLabel(cfg: KitchenConfig, id: string): string {
  return cfg.cabinets.find((x) => x.id === id)?.label ?? cfg.appliances.find((x) => x.id === id)?.label ?? id
}

type FrontProfile = Pick<CabinetSpec, 'width' | 'depth' | 'angledFront'>

export function cabinetAngle(c: FrontProfile): CabinetSpec['angledFront'] {
  const a = c.angledFront
  if (!a || (a.side !== 'start' && a.side !== 'end') || !Number.isFinite(a.runM) || !Number.isFinite(a.riseM)) return undefined
  const runM = Math.min(a.runM, c.width)
  const riseM = Math.min(a.riseM, c.depth)
  return runM > 0 && riseM > 0 ? { side: a.side, runM, riseM } : undefined
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6

/**
 * Corner cabinet: fills a room corner with equal legs along both walls and a
 * 45° door joining the front of one run to the front of the other. Stored as
 * a square-footprint cabinet (depth = width = leg) with an equal cut.
 */
export function cornerCabinet(c: CabinetSpec, roomWidth: number, legM: number, boxDepthM: number): CabinetSpec {
  const leg = Math.max(0.1, legM)
  const cut = Math.min(leg - 0.05, Math.max(0.01, leg - boxDepthM))
  // back wall: whichever end is nearer; side walls: the back corner
  const atEnd = c.wall === 'back' && c.offset + c.width / 2 > roomWidth / 2
  return {
    ...c,
    offset: atEnd ? roomWidth - leg : 0,
    width: leg,
    depth: leg,
    angledFront: { side: atEnd ? 'start' : 'end', runM: cut, riseM: cut },
  }
}

/** Box depth of each run a corner cabinet joins, or undefined if it is not one. */
export function cornerBoxDepth(c: CabinetSpec, roomWidth: number): number | undefined {
  const a = cabinetAngle(c)
  if (!a || !near(a.runM, a.riseM) || !near(c.width, c.depth)) return undefined
  const atStart = near(c.offset, 0) && a.side === 'end'
  const atEnd = c.wall === 'back' && near(c.offset + c.width, roomWidth) && a.side === 'start'
  return atStart || atEnd ? c.depth - a.riseM : undefined
}

/** The two door edges, along-wall distance and depth relative to the cabinet. */
function frontEdges(c: FrontProfile, a = cabinetAngle(c)): [Vec2, Vec2] {
  if (!a) return [v2(0, c.depth), v2(c.width, c.depth)]
  return a.side === 'start'
    ? [v2(0, c.depth - a.riseM), v2(a.runM, c.depth)]
    : [v2(c.width - a.runM, c.depth), v2(c.width, c.depth - a.riseM)]
}

function cabinetPoint(c: CabinetSpec, roomWidth: number, p: Vec2): Vec2 {
  const along = c.offset + p.x
  if (c.wall === 'back') return v2(along, p.y)
  if (c.wall === 'left') return v2(p.y, along)
  return v2(roomWidth - p.y, along)
}

export function cabinetFootprint(c: CabinetSpec, roomWidth: number): Vec2[] {
  const a = cabinetAngle(c)
  const [start, end] = frontEdges(c, a)
  const local = [v2(0, 0), v2(c.width, 0)]
  if (a?.side === 'start') local.push(v2(c.width, c.depth))
  local.push(end, start)
  if (a?.side === 'end') local.push(v2(0, c.depth))
  const points = local.filter((p, i) => dist2(p, local[(i + 1) % local.length]) > 1e-9)
    .map((p) => cabinetPoint(c, roomWidth, p))
  return c.wall === 'left' ? points.reverse() : points
}

export function cabinetFrontWidth(c: FrontProfile): number {
  const [start, end] = frontEdges(c)
  return dist2(start, end)
}

/** Geometry in the viewer's left-to-right order, independent of mounting wall. */
export function cabinetFront(c: CabinetSpec, roomWidth: number) {
  const [start, end] = frontEdges(c).map((p) => cabinetPoint(c, roomWidth, p))
  const [left, right] = c.wall === 'left' ? [end, start] : [start, end]
  const a = v3(left.x, left.y, c.elevation)
  const b = v3(right.x, right.y, c.elevation)
  const uAxis = norm3(sub3(b, a))
  const normal = cross3(v3(0, 0, 1), uAxis)
  return { a, b, uAxis, normal, width: dist2(left, right) }
}

/** Door details with defaults: one flat matte door, no handles in the way. */
export function doorOf(c: FrontProfile & Pick<CabinetSpec, 'door'>): DoorSpec {
  return {
    count: cabinetFrontWidth(c) > 0.62 ? 2 : 1,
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
  const width = cabinetFrontWidth(c)
  // an edge feature only matters if it reaches into the band
  const reachB = (depth: number) => Math.max(0, doorBottom + depth - bandBottom)
  const reachT = (depth: number) => Math.max(0, bandTop - (doorTop - depth))
  const ins = { l: margin * width, r: margin * width, b: margin * h, t: margin * h }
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
  const maxU = width * 0.45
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
  const { a, b, normal, uAxis, width } = cabinetFront(c, cfg.room.width)
  const up = v3(0, 0, 1)
  const bandBottom = c.projectionBand?.bottom ?? c.elevation
  const bandTop = c.projectionBand?.top ?? c.elevation + c.height
  const faceHeight = bandTop - bandBottom
  const zMid = (bandBottom + bandTop) / 2
  const center = { ...lerp3(a, b, 0.5), z: zMid }
  const ins = contentInsets(c, cfg.surfaceMargin)
  const cw = width - ins.l - ins.r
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
  return {
    id: c.id,
    label: c.label,
    center,
    normal,
    uAxis,
    vAxis: up,
    width,
    height: faceHeight,
    content: [corner(-1, 1), corner(1, 1), corner(1, -1), corner(-1, -1)],
    contentWidth: cw,
    contentHeight: ch,
    contentOffset: v2(ou, ov),
    floorA: v2(a.x, a.y),
    floorB: v2(b.x, b.y),
  }
}

/** Every door that can take projection: recipe doors and animation-only doors. */
export function projectableSurfaces(cfg: KitchenConfig): SurfaceFace[] {
  return cfg.cabinets.filter(canProject).map((c) => surfaceFace(c, cfg))
}

/** Whether recipe content may appear on a cabinet: projectable and not limited to animations. */
export function canShowRecipe(c: CabinetSpec): boolean {
  return canProject(c) && c.recipeContent !== false
}

/** Doors the recipe can be placed on. Selection, proximity and pinning use these. */
export function recipeSurfaces(cfg: KitchenConfig): SurfaceFace[] {
  return cfg.cabinets.filter(canShowRecipe).map((c) => surfaceFace(c, cfg))
}

interface FloorObstacle {
  min: Vec2
  max: Vec2
  edges?: FootprintEdge[]
}

const floorBounds = (b: Box3): FloorObstacle => ({ min: v2(b.min.x, b.min.y), max: v2(b.max.x, b.max.y) })

export function floorObstacles(cfg: KitchenConfig): FloorObstacle[] {
  const fixtures = [
    ...cfg.appliances.filter((a) => a.elevation < 0.3).map((a) => applianceBox(a, cfg)),
    ...cfg.countertops.map((c) => countertopBox(c, cfg)),
  ]
  const cabinets = cfg.cabinets.filter((c) => c.elevation < 0.3).map((c) => ({
    ...floorBounds(cabinetBox(c, cfg)),
    edges: cabinetAngle(c) ? footprintEdges(cabinetFootprint(c, cfg.room.width)) : undefined,
  }))
  return [...cabinets, ...fixtures.map(floorBounds)]
}

export function floorObstacleContains(o: FloorObstacle, p: Vec2, clearance = 0): boolean {
  if (p.x <= o.min.x - clearance || p.x >= o.max.x + clearance || p.y <= o.min.y - clearance || p.y >= o.max.y + clearance) return false
  return o.edges?.every(({ normal, limit }) => dot2(p, normal) < limit + clearance - 1e-9) ?? true
}

/**
 * Push a floor point out of walls and floor-standing obstacles, keeping a body
 * radius of clearance. Used by the simulator and by the drag handle.
 */
export function constrainToWalkable(p: Vec2, cfg: KitchenConfig, clearance = 0.22): Vec2 {
  let x = Math.min(cfg.room.width - clearance, Math.max(clearance, p.x))
  let y = Math.min(cfg.room.depth - clearance, Math.max(clearance, p.y))
  const obstacles = floorObstacles(cfg)
  const inRoom = (c: { nx: number; ny: number }) =>
    c.nx >= clearance && c.nx <= cfg.room.width - clearance && c.ny >= clearance && c.ny <= cfg.room.depth - clearance
  for (let pass = 0; pass < 2; pass++) {
    for (const o of obstacles) {
      if (!floorObstacleContains(o, v2(x, y), clearance)) continue
      const x0 = o.min.x - clearance
      const x1 = o.max.x + clearance
      const y0 = o.min.y - clearance
      const y1 = o.max.y + clearance
      // Exit through the nearest edge of the clearance boundary inside the room.
      const options = o.edges
        ? o.edges.map(({ normal, limit }) => {
          const d = limit + clearance - dot2(v2(x, y), normal)
          return { d, nx: x + d * normal.x, ny: y + d * normal.y }
        })
        : [
          { d: x - x0, nx: x0, ny: y },
          { d: x1 - x, nx: x1, ny: y },
          { d: y - y0, nx: x, ny: y0 },
          { d: y1 - y, nx: x, ny: y1 },
        ]
      const nearest = options.filter(inRoom).sort((a, b) => a.d - b.d)[0]
      if (nearest) {
        x = nearest.nx
        y = nearest.ny
      }
    }
  }
  return v2(x, y)
}
