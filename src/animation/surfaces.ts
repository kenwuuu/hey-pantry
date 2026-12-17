import type { Quad, Vec3 } from '../contracts/geometry'
import { WALL_SURFACE_ID, type KitchenConfig, type WallId } from '../contracts/kitchen'
import { rasterQuadHomography } from '../spatial/homography'
import { rasterMappingFor } from '../spatial/rasterMapping'
import { cabinetFront, canProject, wallNormal } from '../spatial/surfaces'
import { len3, sub3 } from '../spatial/vec'
import { wallBandCorners } from '../spatial/wallSurface'

// A few millimetres of reveal between adjacent doors still belong to one run.
export const SURFACE_JOIN_TOLERANCE_M = 0.005

export interface AnimationSurface {
  id: string
  label: string
  kind: 'cabinet' | 'wall'
  /** Full face, TL TR BR BL, in kitchen coordinates. */
  corners: Quad<Vec3>
  normal: Vec3
  widthM: number
  heightM: number
  /** Left edge on an unfolded view of the kitchen walls. */
  layoutX: number
  projectable: boolean
}

export type AnimationTarget =
  | { kind: 'cabinets'; projectableOnly?: boolean }
  | { kind: 'surfaces'; ids: readonly string[] }

/** Resolve just the faces that the calibrated projector can actually illuminate. */
export function mappedAnimationFaces(config: KitchenConfig, surfaces: readonly AnimationSurface[]) {
  return surfaces.flatMap((surface) => {
    const corners = surface.projectable ? rasterMappingFor(config, surface.id)?.corners : undefined
    const warp = corners && rasterQuadHomography(corners)
    return corners && warp ? [{ surface, corners, warp }] : []
  })
}

function layoutPosition(wall: WallId, corners: Quad<Vec3>, roomWidth: number): number {
  const [left, right] = corners
  const width = len3(sub3(right, left))
  if (wall === 'left') return -left.y
  if (wall === 'right') return roomWidth + left.y
  // Anchor back-wall corner doors to the straight run they meet.
  return left.y > right.y ? right.x - width : left.x
}

export function animationSurfaces(cfg: KitchenConfig): AnimationSurface[] {
  const surfaces = cfg.cabinets.map((cab): AnimationSurface => {
    const { a, b, normal, width } = cabinetFront(cab, cfg.room.width)
    const top = cab.elevation + cab.height
    const corners: Quad<Vec3> = [{ ...a, z: top }, { ...b, z: top }, b, a]
    return {
      id: cab.id, label: cab.label, kind: 'cabinet', corners, normal, widthM: width, heightM: cab.height,
      layoutX: layoutPosition(cab.wall, corners, cfg.room.width), projectable: canProject(cab),
    }
  })
  const wall = cfg.wallSurface
  if (wall) {
    const corners = wallBandCorners(cfg, wall)
    surfaces.push({
      id: WALL_SURFACE_ID, label: 'Back wall band', kind: 'wall', corners, normal: wallNormal(wall.wall),
      widthM: wall.width, heightM: wall.top - wall.bottom,
      layoutX: layoutPosition(wall.wall, corners, cfg.room.width), projectable: true,
    })
  }
  return surfaces.filter((surface) => surface.widthM > 0 && surface.heightM > 0)
}

export function targetSurfaces(cfg: KitchenConfig, target: AnimationTarget): AnimationSurface[] {
  const surfaces = animationSurfaces(cfg)
  if (target.kind === 'surfaces') {
    const ids = new Set(target.ids)
    return surfaces.filter((surface) => ids.has(surface.id))
  }
  return surfaces.filter((surface) => surface.kind === 'cabinet' && (!target.projectableOnly || surface.projectable))
}
