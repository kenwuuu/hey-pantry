import type { KitchenConfig } from '../contracts/kitchen'
import { computeProximity, type ProximityContext } from './proximity'
import type { SurfaceFace } from './surfaces'
import { v2 } from './vec'

export interface ZoneMap {
  cols: number
  rows: number
  cellM: number
  /** Index into `surfaceIds` of the nearest eligible surface, or 255 for none. */
  owner: Uint8Array
  /** 1 where the two nearest eligible surfaces are within the hysteresis margin. */
  band: Uint8Array
  /** 1 where the active surface would be retained (it is eligible and within margin of the best). */
  retain: Uint8Array
  surfaceIds: string[]
}

/**
 * Samples the selection policy over the floor. Shows where each surface wins,
 * the hysteresis band between them, and the region in which the currently
 * active surface is retained, for an operator facing `heading` (null = facing
 * ignored). Pure function of config + active id + heading.
 */
export function computeZoneMap(cfg: KitchenConfig, faces: SurfaceFace[], activeId: string | null, cellM = 0.05, heading: number | null = null, headingConfidence = 1, ctx: ProximityContext = {}): ZoneMap {
  const cols = Math.ceil(cfg.room.width / cellM - 1e-6)
  const rows = Math.ceil(cfg.room.depth / cellM - 1e-6)
  const owner = new Uint8Array(cols * rows).fill(255)
  const band = new Uint8Array(cols * rows)
  const retain = new Uint8Array(cols * rows)
  const ids = faces.map((f) => f.id)
  const h = cfg.selection.hysteresisM
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = v2((c + 0.5) * cellM, (r + 0.5) * cellM)
      const prox = computeProximity(cfg, faces, p, heading, headingConfidence, ctx).filter((e) => e.eligible).sort((a, b) => a.scoreM - b.scoreM)
      const i = r * cols + c
      if (!prox.length) continue
      owner[i] = ids.indexOf(prox[0].surfaceId)
      if (prox[1] && prox[1].scoreM - prox[0].scoreM < h) band[i] = 1
      const act = prox.find((e) => e.surfaceId === activeId)
      if (act && act.scoreM - prox[0].scoreM < h) retain[i] = 1
    }
  }
  return { cols, rows, cellM, owner, band, retain, surfaceIds: ids }
}
