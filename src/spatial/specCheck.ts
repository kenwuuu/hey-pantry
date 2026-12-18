import { WALL_SURFACE_ID, type KitchenConfig, type WallId } from '../contracts/kitchen'
import { buildCameraModel, inFrame, projectPoint } from './camera'
import { overlappingCabinets, wallLength } from './layout'
import { projectorCoverage, projectorTarget, solveProjection, type ProjectionCoverage } from './projector'
import { canProject, canShowRecipe, doorOf, floorObstacleContains, floorObstacles, projectableSurfaces } from './surfaces'
import { v3 } from './vec'
import { rasterMappingFor } from './rasterMapping'
import { isMotorizedProjector } from './projector'
import { wallReach, wallWindowSize } from './wallSurface'

/**
 * Real-world sanity checks on a kitchen spec: does what was measured fit
 * together, and will the projector and camera do their job in this room?
 * Pure; the Kitchen module shows the results.
 */

export type IssueLevel = 'bad' | 'warn'
export type IssueArea = 'room' | 'cabinets' | 'counters' | 'appliances' | 'wall' | 'camera' | 'projector' | 'environment'

export interface SpecIssue {
  level: IssueLevel
  area: IssueArea
  /** Element the issue is about (cabinet id, …), for jumping to it. */
  target?: string
  message: string
}

/** Typical vertical gap between a counter and the upper cabinets above it. */
export const UPPER_CLEARANCE_TYPICAL_M = 0.45
export const UPPER_CLEARANCE_MIN_M = 0.38
/** Contrast below this reads as washed out. */
export const MIN_CONTRAST = 3
/** Text stays legible down to roughly this pixel density on the door. */
export const MIN_PX_PER_CM = 4

export interface SurfaceOptics {
  id: string
  label: string
  throwM: number
  /** Full image size at that throw, measured square to the beam. */
  imageW: number
  imageH: number
  contentW: number
  contentH: number
  fits: boolean
  pxPerCm: number
  incidenceDeg: number
  inFocus: boolean
  coverage: ProjectionCoverage
  mapped: boolean
  /** Projected illuminance and the resulting luminance of white content on this door. */
  projectedLux: number
  whiteNits: number
  contrastLightsOn: number
  contrastDaylight: number
  hotspot: boolean
}

export function surfaceOptics(cfg: KitchenConfig): SurfaceOptics[] {
  const p = cfg.projector
  const env = cfg.environment
  const faces = projectableSurfaces(cfg)
  const coverage = projectorCoverage(cfg, faces)
  return faces.map((face) => {
    const cab = cfg.cabinets.find((c) => c.id === face.id)!
    const door = doorOf(cab)
    const aim = projectorTarget(p, face)
    const reach = coverage.get(face.id)!
    const sol = solveProjection(p, aim.panDeg, aim.tiltDeg, face, env.daylightLux, reach.mapping?.corners)
    const imageW = sol.throwM / p.throwRatio
    const [near, far] = p.focusRangeM ?? [0, Infinity]
    const lightsOn = env.daylightLux + env.roomLightLux
    return {
      id: face.id,
      label: face.label,
      throwM: sol.throwM,
      imageW,
      imageH: (imageW * p.resolution.height) / p.resolution.width,
      contentW: face.contentWidth,
      contentH: face.contentHeight,
      fits: sol.contentFits,
      pxPerCm: sol.pxPerCm,
      incidenceDeg: sol.incidenceDeg,
      inFocus: sol.throwM >= near && sol.throwM <= far,
      coverage: reach.status,
      mapped: !!reach.mapping,
      projectedLux: sol.projectedLux,
      whiteNits: (sol.projectedLux * door.reflectance) / Math.PI,
      contrastLightsOn: (sol.projectedLux + lightsOn) / Math.max(1, lightsOn),
      contrastDaylight: (sol.projectedLux + env.daylightLux) / Math.max(1, env.daylightLux),
      hotspot: door.gloss && sol.incidenceDeg < 20,
    }
  })
}

/**
 * Share of the walkable floor where a standing person is fully in frame
 * (feet and head), sampled on a 10 cm grid.
 */
export function cameraCoverage(cfg: KitchenConfig): { full: number; partial: number } {
  const cam = buildCameraModel(cfg.camera)
  const obstacles = floorObstacles(cfg)
  const cell = 0.1
  let n = 0
  let full = 0
  let partial = 0
  for (let x = cell / 2; x < cfg.room.width; x += cell) {
    for (let y = cell / 2; y < cfg.room.depth; y += cell) {
      if (obstacles.some((o) => floorObstacleContains(o, { x, y }))) continue
      n++
      const foot = projectPoint(cam, v3(x, y, 0))
      const head = projectPoint(cam, v3(x, y, cfg.occupant.heightM))
      const f = !!foot && inFrame(cam, foot)
      const h = !!head && inFrame(cam, head)
      if (f && h) full++
      else if (f || h) partial++
    }
  }
  return { full: n ? full / n : 0, partial: n ? partial / n : 0 }
}

const WALL_NAME: Record<WallId, string> = { back: 'back wall', left: 'left wall', right: 'right wall' }

export function checkSpec(cfg: KitchenConfig, len: (m: number) => string): SpecIssue[] {
  const out: SpecIssue[] = []
  const push = (level: IssueLevel, area: IssueArea, message: string, target?: string) => out.push({ level, area, message, target })
  const { width: W, depth: D, height: H } = cfg.room

  // ── things on walls must fit on the wall and under the ceiling
  const mounted = [
    ...cfg.cabinets.map((c) => ({ area: 'cabinets' as const, name: c.label, ...c })),
    ...cfg.appliances.map((a) => ({ area: 'appliances' as const, name: a.label, ...a })),
    ...cfg.countertops.map((c) => ({ area: 'counters' as const, name: c.id, ...c, elevation: c.height - c.thickness, height: c.thickness })),
  ]
  for (const m of mounted) {
    const L = wallLength(cfg, m.wall)
    if (m.offset < -0.005) push('bad', m.area, `${m.name} starts ${len(-m.offset)} before the end of the ${WALL_NAME[m.wall]}`, m.id)
    if (m.offset + m.width > L + 0.005) push('bad', m.area, `${m.name} runs ${len(m.offset + m.width - L)} past the end of the ${WALL_NAME[m.wall]} (${len(L)})`, m.id)
    if (m.elevation + m.height > H + 0.005) push('bad', m.area, `${m.name} goes ${len(m.elevation + m.height - H)} above the ceiling`, m.id)
    const across = m.wall === 'back' ? D : W
    if (m.depth > across * 0.5) push('warn', m.area, `${m.name} is ${len(m.depth)} deep, over half the room`, m.id)
  }

  // ── cabinets
  const overlaps = overlappingCabinets(cfg)
  for (const id of overlaps) push('bad', 'cabinets', `${cfg.cabinets.find((c) => c.id === id)?.label ?? id} overlaps another cabinet`, id)
  for (const c of cfg.cabinets) {
    const door = doorOf(c)
    if (c.projectable && !canProject(c)) push('warn', 'cabinets', `${c.label} is marked projectable but has ${door.style === 'glass' ? 'glass' : 'open'} doors; it is skipped`, c.id)
    if (c.projectionBand) {
      const { bottom, top } = c.projectionBand
      if (bottom < c.elevation - 0.005 || top > c.elevation + c.height + 0.005 || top <= bottom)
        push('bad', 'cabinets', `${c.label}'s projection band (${len(bottom)}–${len(top)}) is not inside the door`, c.id)
    }
    if (c.kind === 'upper') {
      for (const ct of cfg.countertops) {
        if (ct.wall !== c.wall) continue
        const overlap = Math.min(ct.offset + ct.width, c.offset + c.width) - Math.max(ct.offset, c.offset)
        if (overlap <= 0.02 || ct.height > c.elevation) continue
        const gap = c.elevation - ct.height
        if (gap < UPPER_CLEARANCE_MIN_M)
          push('warn', 'cabinets', `${c.label} is only ${len(gap)} above the counter; ${len(UPPER_CLEARANCE_TYPICAL_M)} is typical`, c.id)
        break
      }
    }
  }
  const faces = projectableSurfaces(cfg)
  if (faces.length === 0) push('bad', 'cabinets', 'No cabinet can take projection: mark at least one solid door projectable')
  else if (!cfg.cabinets.some(canShowRecipe)) push('bad', 'cabinets', 'No door can show the recipe: every projectable door is set to animations only')
  for (const f of faces) {
    if (f.contentWidth < 0.15 || f.contentHeight < 0.12)
      push('warn', 'cabinets', `${f.label}'s content area is only ${len(f.contentWidth)} × ${len(f.contentHeight)} after margins, frame and handles`, f.id)
  }

  // ── wall band
  const wb = cfg.wallSurface
  if (wb) {
    const L = wallLength(cfg, wb.wall)
    if (wb.offset < -0.005 || wb.offset + wb.width > L + 0.005) push('bad', 'wall', `The wall band runs off the ${WALL_NAME[wb.wall]} (${len(L)} long)`)
    if (wb.top <= wb.bottom + 0.05) push('bad', 'wall', 'The wall band top must be above its bottom')
    else if (wallWindowSize(wb).widthM >= wb.width - 1e-6) push('warn', 'wall', 'The window is as wide as the band, so it has no room to glide')
    if (cfg.projectionTarget === 'wall') {
      if (!rasterMappingFor(cfg, WALL_SURFACE_ID)) push('warn', 'wall', 'The recipe is set to the wall, but the wall band is not mapped yet (Projection → Edit corners)')
      if (!isMotorizedProjector(cfg.projector)) {
        const reach = wallReach(cfg)
        if (!reach) push('bad', 'wall', 'The fixed projector does not reach the wall band at all')
        else if (reach[0] > wb.offset + 0.01 || reach[1] < wb.offset + wb.width - 0.01) {
          push('warn', 'wall', `The fixed projector covers ${len(reach[0])}–${len(reach[1])} of the band; the window is cut off beyond that`)
        }
      }
    }
  }

  // ── projector
  const p = cfg.projector
  if (p.position.x < 0 || p.position.x > W || p.position.y < 0 || p.position.y > D) push('bad', 'projector', 'Projector is outside the room')
  if (p.position.z > H) push('bad', 'projector', `Projector lens is ${len(p.position.z - H)} above the ceiling`)
  else if (p.position.z < 2.0) push('warn', 'projector', `Projector lens is at ${len(p.position.z)}; below about ${len(2)} people walk through the beam`)
  if (p.zoomRange && (p.throwRatio < p.zoomRange[0] - 1e-6 || p.throwRatio > p.zoomRange[1] + 1e-6))
    push('bad', 'projector', `Throw ratio ${p.throwRatio.toFixed(2)} is outside the lens zoom range ${p.zoomRange[0].toFixed(2)}–${p.zoomRange[1].toFixed(2)}`)
  const optics = surfaceOptics(cfg)
  for (const o of optics) {
    if (o.coverage === 'outside-raster' || o.coverage === 'unmapped') continue
    if (o.coverage === 'mount-limit') push('bad', 'projector', `${o.label} is outside the pan/tilt limits`, o.id)
    if (!o.fits) push('warn', 'projector', `Image on ${o.label} is ${len(o.imageW)} wide at ${len(o.throwM)}, too small for its content area; lower the throw ratio or mount farther away`, o.id)
    if (!o.inFocus) push('warn', 'projector', `${o.label} is ${len(o.throwM)} away, outside the focus range`, o.id)
    if (!o.mapped && o.incidenceDeg > cfg.selection.maxIncidenceDeg) push('warn', 'projector', `${o.label} is hit at ${o.incidenceDeg.toFixed(0)}°, steeper than the ${cfg.selection.maxIncidenceDeg}° limit; it will never be selected`, o.id)
    if (o.hotspot) push('warn', 'projector', `${o.label} is glossy and hit nearly head-on; expect a visible hotspot`, o.id)
  }
  const fixedOutside = optics.filter((o) => o.coverage === 'outside-raster' || o.coverage === 'unmapped')
  if (fixedOutside.length) {
    const detail = fixedOutside[0].coverage === 'unmapped' ? 'without saved projector corners' : 'outside the modeled fixed projector image'
    push('warn', 'projector', `Fixed setup leaves ${fixedOutside.map((o) => o.label).join(', ')} ${detail}.`, fixedOutside.length === 1 ? fixedOutside[0].id : undefined)
  }
  // light and detail are about the projector as a whole: one line each, naming the doors
  const lightsOn = cfg.environment.daylightLux + cfg.environment.roomLightLux
  const dim = optics.filter((o) => o.coverage === 'reachable' && o.contrastLightsOn < MIN_CONTRAST)
  if (dim.length) {
    // contrast = 1 + projected/ambient, so reaching MIN_CONTRAST needs projected ≥ (MIN_CONTRAST − 1)·ambient
    const need = Math.max(...dim.map((o) => (p.lumens * (MIN_CONTRAST - 1) * lightsOn) / Math.max(1e-6, o.projectedLux)))
    const daylightOk = dim.every((o) => o.contrastDaylight >= MIN_CONTRAST)
    push(
      'warn',
      'projector',
      `With the lights fully on, content washes out on ${dim.map((o) => `${o.label} ${o.contrastLightsOn.toFixed(1)}:1`).join(', ')} (${MIN_CONTRAST}:1 reads well). ${daylightOk ? 'Fine with the lights off; dim them while projecting, or' : 'Use'} about ${Math.ceil(need / 100) * 100} lm.`,
      dim.length === 1 ? dim[0].id : undefined,
    )
  }
  const coarse = optics.filter((o) => o.coverage === 'reachable' && o.fits && o.pxPerCm < MIN_PX_PER_CM)
  if (coarse.length) push('warn', 'projector', `Small text will be hard to read on ${coarse.map((o) => `${o.label} (${o.pxPerCm.toFixed(1)} px/cm)`).join(', ')}; raise the throw ratio or projector resolution`)

  // ── camera
  const c = cfg.camera
  if (c.position.x < 0 || c.position.x > W || c.position.y < 0 || c.position.y > D || c.position.z > H) push('bad', 'camera', 'Camera is outside the room')
  else if (c.position.z < 1.9) push('warn', 'camera', `Camera at ${len(c.position.z)} is low; people will block each other and the counters`)
  const cov = cameraCoverage(cfg)
  if (cov.full < 0.75) push('warn', 'camera', `A standing person is fully in frame on only ${Math.round(cov.full * 100)}% of the walkable floor`)
  const cam = buildCameraModel(c)
  for (const f of faces) {
    // where someone reading this door stands
    const nx = f.center.x + f.normal.x * 0.75
    const ny = f.center.y + f.normal.y * 0.75
    const foot = projectPoint(cam, v3(nx, ny, 0))
    if (!foot || !inFrame(cam, foot)) push('warn', 'camera', `The camera cannot see the floor in front of ${f.label}`, f.id)
  }
  if (c.target.z >= c.position.z) push('warn', 'camera', 'Camera aim point is not below the camera; it should look down at the floor')

  // ── people & light
  const o = cfg.occupant
  if (o.heightM < 1.2 || o.heightM > 2.1) push('warn', 'environment', `Occupant height ${len(o.heightM)} is unusual; it sizes the simulated body`)
  if (cfg.environment.daylightLux + cfg.environment.roomLightLux > 1500) push('warn', 'environment', 'Over 1500 lx at the counter is very bright for a projector to compete with')

  return out
}
