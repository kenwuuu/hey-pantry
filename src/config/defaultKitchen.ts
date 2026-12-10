import { WALL_SURFACE_ID, type FloorCalibrationPoint, type KitchenConfig } from '../contracts/kitchen'
import { buildCameraModel, projectFloor } from '../spatial/camera'
import { DEFAULT_FIXED_AIM, isMotorizedProjector } from '../spatial/projector'
import { normaliseRasterMappings } from '../spatial/rasterMapping'
import { cabinetAngle } from '../spatial/surfaces'

/**
 * PLACEHOLDER GEOMETRY. These dimensions are typical of an L-shaped residential
 * kitchen and stand in until the site survey is done. Everything here is
 * editable in Calibration mode and persisted per browser.
 *
 * Plan (kitchen frame, metres; back wall at the top):
 *
 *   x→ 0        0.7      1.4      2.1        2.86    3.45      4.2
 *   y=0 ┌──U1────┬──U2────┬──U3────┬──HOOD────┬──U4───┬─FRIDGE──┐
 *       │ corner │ sink   │ base   │ RANGE    │ base  │         │
 *   0.6 │   ╲────┴────────┴────────┴──────────┴───────┴─────────┤
 *       ├──┐ ╲ 45° corner doors (U1, B1)                ┌──┐  │
 *   1.4 │U5│                                              │P1│  │
 *       │U6│                     floor                    └──┘  │
 *   2.4 ├──┘                                                    │
 *       │                                               camera ◣│
 *   3.6 └───────────────────────────────────────────────────────┘
 */
const UPPER = { kind: 'upper' as const, depth: 0.34, elevation: 1.42, height: 0.72, projectable: true }
const BASE = { kind: 'base' as const, depth: 0.58, elevation: 0.1, height: 0.78, projectable: false }

const base: Omit<KitchenConfig, 'floorCalibration'> = {
  version: 1,
  name: 'Placeholder L-kitchen 4.2 × 3.6 m',
  room: { width: 4.2, depth: 3.6, height: 2.6 },
  cabinets: [
    // corner cabinets: 45° door joining the back run to the left run
    { id: 'U1', label: 'U1', wall: 'back', offset: 0.0, ...UPPER, width: 0.7, depth: 0.7, angledFront: { side: 'end', runM: 0.36, riseM: 0.36 } },
    { id: 'U2', label: 'U2', wall: 'back', offset: 0.7, width: 0.7, ...UPPER },
    { id: 'U3', label: 'U3', wall: 'back', offset: 1.4, width: 0.7, ...UPPER },
    { id: 'U4', label: 'U4', wall: 'back', offset: 2.86, width: 0.59, ...UPPER },
    { id: 'U5', label: 'U5', wall: 'left', offset: 0.7, width: 0.7, ...UPPER },
    { id: 'U6', label: 'U6', wall: 'left', offset: 1.4, width: 0.7, ...UPPER },
    { id: 'P1', label: 'P1', kind: 'tall', wall: 'right', offset: 1.1, width: 0.6, depth: 0.6, elevation: 0.1, height: 2.1, projectable: true, projectionBand: { bottom: 1.15, top: 1.85 } },
    { id: 'B1', label: 'B1', wall: 'back', offset: 0.0, ...BASE, width: 0.8, depth: 0.8, angledFront: { side: 'end', runM: 0.22, riseM: 0.22 } },
    { id: 'B2', label: 'B2', wall: 'back', offset: 0.8, width: 0.8, ...BASE },
    { id: 'B3', label: 'B3', wall: 'back', offset: 1.6, width: 0.5, ...BASE },
    { id: 'B4', label: 'B4', wall: 'back', offset: 2.86, width: 0.59, ...BASE },
    { id: 'B5', label: 'B5', wall: 'left', offset: 0.8, width: 0.8, ...BASE },
    { id: 'B6', label: 'B6', wall: 'left', offset: 1.6, width: 0.8, ...BASE },
    { id: 'F1', label: 'F1', kind: 'upper', wall: 'back', offset: 3.45, width: 0.75, depth: 0.6, elevation: 1.9, height: 0.55, projectable: false },
  ],
  appliances: [
    { id: 'range', label: 'RANGE', kind: 'range', wall: 'back', offset: 2.1, width: 0.76, depth: 0.62, elevation: 0, height: 0.92 },
    { id: 'hood', label: 'HOOD', kind: 'hood', wall: 'back', offset: 2.1, width: 0.76, depth: 0.5, elevation: 1.55, height: 0.32 },
    { id: 'sink', label: 'SINK', kind: 'sink', wall: 'back', offset: 0.88, width: 0.64, depth: 0.46, elevation: 0.72, height: 0.2 },
    { id: 'fridge', label: 'FRIDGE', kind: 'fridge', wall: 'back', offset: 3.45, width: 0.75, depth: 0.72, elevation: 0, height: 1.85 },
  ],
  countertops: [
    { id: 'CT-back-a', wall: 'back', offset: 0, width: 2.1, depth: 0.62, height: 0.92, thickness: 0.04 },
    { id: 'CT-back-b', wall: 'back', offset: 2.86, width: 0.59, depth: 0.62, height: 0.92, thickness: 0.04 },
    { id: 'CT-left', wall: 'left', offset: 0.62, width: 1.78, depth: 0.62, height: 0.92, thickness: 0.04 },
  ],
  camera: {
    id: 'cam0',
    position: { x: 4.02, y: 3.42, z: 2.38 },
    target: { x: 1.7, y: 1.05, z: 0.35 },
    resolution: { width: 1280, height: 720 },
    hfovDeg: 96,
    nominalFps: 30,
    model: 'YOLOv8n-pose · 640×384 · CoreML',
  },
  projector: {
    id: 'proj0',
    position: { x: 2.05, y: 1.85, z: 2.55 },
    mountMode: 'fixed',
    fixedAim: { ...DEFAULT_FIXED_AIM },
    throwRatio: 1.4,
    resolution: { width: 1280, height: 720 },
    lumens: 1000,
    slewRateDegPerSec: 110,
    panLimitDeg: [-175, 175],
    tiltLimitDeg: [0, 80],
    lensOffset: 0,
    zoomRange: [1.2, 1.6],
    focusRangeM: [0.8, 6],
  },
  surfaceWarps: [],
  // backsplash between the counter top and the upper cabinets, where the fixed projector reaches
  wallSurface: { wall: 'back', offset: 0.9, width: 1.4, bottom: 0.92, top: 1.42, aspect: 1.6 },
  projectionTarget: 'doors',
  selection: { dwellMs: 650, hysteresisM: 0.1, maxDistanceM: 1.8, maxViewAngleDeg: 78, maxIncidenceDeg: 68, useFacing: true, maxGazeAngleDeg: 110, gazeWeightM: 0.5, facingExcludeConfidence: 0.7,
    apparentSize: true, gazeToContent: true, comfortConeDeg: 30, sightline: 'exclude', bodyShadow: 'exclude', occlusionPenaltyM: 0.6,
    walkingFallback: false, walkingWeightM: 0.2, taskHint: false, taskBonusM: 0.15,
  },
  tracking: { minConfidence: 0.4, alpha: 0.5, beta: 0.1, coastMs: 900, footOffsetM: 0.2 },
  surfaceMargin: 0.06,
  environment: { daylightLux: 110, roomLightLux: 420 },
  occupant: { heightM: 1.72, shoulderWidthM: 0.4 },
}

/** Marker positions taped on the floor during calibration (metres). */
export const DEFAULT_MARKERS: { id: string; x: number; y: number }[] = [
  { id: 'M1', x: 1.0, y: 1.0 },
  { id: 'M2', x: 2.4, y: 1.0 },
  { id: 'M3', x: 3.3, y: 1.4 },
  { id: 'M4', x: 3.0, y: 2.6 },
  { id: 'M5', x: 1.2, y: 2.8 },
  { id: 'M6', x: 2.0, y: 1.9 },
]

/**
 * Image positions as an operator would click them: the exact projection plus
 * a small deterministic click error (~0.5 px).
 */
export function markersFromCamera(cfg: Omit<KitchenConfig, 'floorCalibration'>, markers = DEFAULT_MARKERS): FloorCalibrationPoint[] {
  const cam = buildCameraModel(cfg.camera)
  return markers.map((m, i) => {
    const px = projectFloor(cam, m) ?? { u: cam.cx, v: cam.cy }
    return { id: m.id, floor: { x: m.x, y: m.y }, image: { u: px.u + Math.sin(i * 2.1) * 0.5, v: px.v + Math.cos(i * 1.7) * 0.5 } }
  })
}

/**
 * A camera edit, with the floor markers kept consistent with it. Placeholder
 * markers are re-derived from the new camera. Markers clicked on a real image
 * keep their floor spots; a resolution change rescales their pixels, since the
 * same view is now sampled at a different size.
 */
export function withCamera(before: KitchenConfig, camera: KitchenConfig['camera']): KitchenConfig {
  const base = { ...before, camera }
  if (!before.floorCalibrationMeasured) {
    return { ...base, floorCalibration: markersFromCamera(base, before.floorCalibration.map((m) => ({ id: m.id, x: m.floor.x, y: m.floor.y }))) }
  }
  const sx = camera.resolution.width / before.camera.resolution.width
  const sy = camera.resolution.height / before.camera.resolution.height
  if (sx === 1 && sy === 1) return base
  return { ...base, floorCalibration: before.floorCalibration.map((m) => ({ ...m, image: { u: m.image.u * sx, v: m.image.v * sy } })) }
}

export function createDefaultKitchen(): KitchenConfig {
  return { ...structuredClone(base), floorCalibration: markersFromCamera(base) }
}

/**
 * Fills sections and parameters added after a config was saved or exported,
 * so older JSON keeps loading. Returns null if it is not a v1 kitchen config.
 */
export function normaliseConfig(raw: unknown): KitchenConfig | null {
  const cfg = raw as KitchenConfig
  if (!cfg || cfg.version !== 1 || !Array.isArray(cfg.cabinets) || !cfg.camera || !cfg.projector || !Array.isArray(cfg.floorCalibration)) return null
  const def = createDefaultKitchen()
  const aim = cfg.projector.fixedAim
  return {
    ...cfg,
    projector: {
      ...def.projector,
      ...cfg.projector,
      mountMode: isMotorizedProjector(cfg.projector) ? 'motorized' : 'fixed',
      fixedAim: aim && Number.isFinite(aim.panDeg) && Number.isFinite(aim.tiltDeg) ? aim : def.projector.fixedAim,
    },
    cabinets: cfg.cabinets.map((c) => c.angledFront ? { ...c, angledFront: cabinetAngle(c) } : c),
    appliances: cfg.appliances ?? [],
    countertops: cfg.countertops ?? [],
    surfaceWarps: cfg.surfaceWarps ?? [],
    rasterMappings: normaliseRasterMappings(cfg.rasterMappings, new Set([...cfg.cabinets.map((c) => c.id), WALL_SURFACE_ID])),
    wallSurface: cfg.wallSurface ?? def.wallSurface,
    projectionTarget: cfg.projectionTarget === 'wall' ? 'wall' : 'doors',
    selection: { ...def.selection, ...cfg.selection },
    tracking: { ...def.tracking, ...cfg.tracking },
    environment: { ...def.environment, ...cfg.environment },
    occupant: { ...def.occupant, ...cfg.occupant },
  }
}
