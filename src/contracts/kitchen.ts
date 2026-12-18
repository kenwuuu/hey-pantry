import type { Pixel, Quad, Vec2, Vec3 } from './geometry'

/** Which wall a run of cabinets is attached to. */
export type WallId = 'back' | 'left' | 'right'

export type CabinetKind = 'base' | 'upper' | 'tall'

/** slab: flat door. shaker: frame + recessed centre panel. glass/open: cannot take projection. */
export type DoorStyle = 'slab' | 'shaker' | 'glass' | 'open'

/** Door edge the pulls sit on, as seen facing the door. */
export type HandleEdge = 'none' | 'top' | 'bottom' | 'left' | 'right'

/**
 * What the door front looks like. Affects where content can go (frame,
 * handles) and how bright it reads (reflectance). Optional: cabinets without
 * it behave as one flat matte door, see `doorOf` in spatial/surfaces.ts.
 */
export interface DoorSpec {
  /** Doors side by side across the cabinet width. */
  count: 1 | 2
  style: DoorStyle
  /** Shaker frame (stile/rail) width; content stays on the centre panel. */
  railM: number
  /** Reveal between doors and around the box. */
  gapM: number
  handle: HandleEdge
  /** Keep-out from the handle edge, metres. */
  handleClearM: number
  /** Finish colour, for reference and the door view. */
  color: string
  /** Diffuse reflectance 0–1: matte white ≈ 0.8, light wood ≈ 0.45, dark ≈ 0.1. */
  reflectance: number
  /** Glossy finishes show a projector hotspot at near-normal incidence. */
  gloss: boolean
}

export interface CabinetSpec {
  id: string
  /** Short operator-facing label, e.g. "U2". */
  label: string
  kind: CabinetKind
  wall: WallId
  /** Start offset along the wall, metres (X for back wall, Y for side walls). */
  offset: number
  width: number
  /** Distance the cabinet protrudes from the wall. */
  depth: number
  /** A diagonal door replacing one outside corner of the cabinet footprint. */
  angledFront?: {
    /** Start or end along the mounting wall, in increasing kitchen coordinates. */
    side: 'start' | 'end'
    /** Length cut along the outer front edge, in metres. */
    runM: number
    /** Length cut back from the outer front along the side panel, in metres. */
    riseM: number
  }
  /** Bottom edge height above the floor. */
  elevation: number
  height: number
  /** Whether the door face may receive projected content. */
  projectable: boolean
  /**
   * Whether recipe content may appear on this door. Defaults to true. Set it
   * false to keep a projectable door for animations and voice feedback only:
   * it is still mapped and animated, but never selected for the recipe.
   */
  recipeContent?: boolean
  /**
   * Vertical band of the door used for content, as height above the floor.
   * Defaults to the whole door. Tall doors use an eye-level band.
   */
  projectionBand?: { bottom: number; top: number }
  door?: DoorSpec
}

export type ApplianceKind = 'range' | 'sink' | 'fridge' | 'hood' | 'dishwasher'

export interface ApplianceSpec {
  id: string
  label: string
  kind: ApplianceKind
  wall: WallId
  offset: number
  width: number
  depth: number
  elevation: number
  height: number
}

export interface CountertopSpec {
  id: string
  wall: WallId
  offset: number
  width: number
  depth: number
  /** Work surface height. */
  height: number
  thickness: number
}

/** Pinhole camera with OpenCV conventions (x right, y down, z forward). */
export interface CameraSpec {
  id: string
  position: Vec3
  /** Point the optical axis passes through. */
  target: Vec3
  resolution: { width: number; height: number }
  /** Horizontal field of view, degrees. */
  hfovDeg: number
  nominalFps: number
  /** Detector model descriptor shown in health telemetry. */
  model: string
}

export type ProjectorMountMode = 'fixed' | 'motorized'

export interface ProjectorAngles {
  panDeg: number
  tiltDeg: number
}

export interface ProjectorSpec {
  id: string
  position: Vec3
  /** Omitted in older configurations, which default to fixed. */
  mountMode?: ProjectorMountMode
  /** Stationary lens direction used in fixed mode. */
  fixedAim?: ProjectorAngles
  /** Throw ratio = throw distance / image width. */
  throwRatio: number
  resolution: { width: number; height: number }
  lumens: number
  /** Mount slew rate, degrees per second. */
  slewRateDegPerSec: number
  /** Pan/tilt mechanical limits, degrees. Pan 0 faces the back wall (−Y). */
  panLimitDeg: [number, number]
  tiltLimitDeg: [number, number]
  /**
   * Vertical lens shift: image centre above the lens axis, as a fraction of the
   * image half-height (0 = centred, 1 = bottom edge on the axis, typical of
   * table/ceiling projectors). The mount aims so the image centre lands on target.
   */
  lensOffset?: number
  /** Optical zoom range as [shortest, longest] throw ratio; throwRatio is the current setting. */
  zoomRange?: [number, number]
  /** Distances the lens can focus, metres [near, far]. */
  focusRangeM?: [number, number]
}

/** Light in the room, at the counter. */
export interface EnvironmentSpec {
  /** Typical daylight reaching the cabinet doors, lux (no lights on). */
  daylightLux: number
  /** Added by the ceiling (Hue) lights at full brightness, lux. */
  roomLightLux: number
}

/** The person using the kitchen; sizes the simulated body and detector box. */
export interface OccupantSpec {
  heightM: number
  /** Shoulder width; the body is modelled as a cylinder of half this radius. */
  shoulderWidthM: number
}

/**
 * A floor marker with known kitchen coordinates and its observed pixel in the
 * camera image. Four or more define the image→floor homography.
 */
export interface FloorCalibrationPoint {
  id: string
  floor: Vec2
  image: Pixel
}

/**
 * Per-surface fine correction applied after the geometric pre-warp, in metres
 * on the surface plane (u along width, v along height), corners TL,TR,BR,BL.
 */
export interface SurfaceWarp {
  surfaceId: string
  corners: [Vec2, Vec2, Vec2, Vec2]
}

export interface SelectionParams {
  /** Candidate must stay best for this long before projection switches surfaces. */
  dwellMs: number
  /** Candidate must be closer than the current surface by at least this margin. */
  hysteresisM: number
  /** Surfaces farther than this from the operator are ineligible. */
  maxDistanceM: number
  /** Max angle between the surface normal and the operator direction. */
  maxViewAngleDeg: number
  /** Max angle of incidence from the projector onto a surface. */
  maxIncidenceDeg: number
  /**
   * Use the operator's body facing (torso yaw from pose keypoints, not head or
   * eye gaze) as a tie-breaker. Off = pure distance.
   */
  useFacing: boolean
  /** With a confident facing estimate, surfaces more than this far off it are ineligible. */
  maxGazeAngleDeg: number
  /**
   * How much facing matters versus distance, at full confidence: a surface
   * straight behind is penalised by 2× this (metres), one 90° off by 1×.
   * Scaled down as facing confidence drops, so distance always dominates
   * when the pose estimate is weak.
   */
  gazeWeightM: number
  /** Facing confidence needed before `maxGazeAngleDeg` may exclude a surface. */
  facingExcludeConfidence: number

  // ── visibility rules (each one can be switched off; all off = plain floor distance + facing) ──

  /**
   * Rank by how large the content looks instead of by floor distance:
   * effective distance = 3D distance from the eyes to the content centre
   * ÷ √cos θ (θ = angle between the door normal and the line to the eyes).
   * A door seen at 60° counts as 1.41× farther, at 75° as ~2×. Max distance
   * and hysteresis then apply to the effective distance.
   */
  apparentSize: boolean
  /**
   * Measure facing to the content centre with a comfort cone: no penalty
   * within `comfortConeDeg`, rising smoothly to the full penalty straight
   * behind. Off = facing to the closest point of the door, 1 − cos gaze.
   */
  gazeToContent: boolean
  comfortConeDeg: number
  /** Sightline from the eyes to the content, tested against cabinets and appliances. */
  sightline: OcclusionMode
  /** Projector beam to the content, tested against the operator's body (their own shadow). */
  bodyShadow: OcclusionMode
  /** Score penalty at full occlusion when a check is set to 'penalise', metres. */
  occlusionPenaltyM: number
  /**
   * When the facing estimate has faded (standing still), keep using the held
   * heading (the last walking or pose direction) at this weight instead of
   * letting the penalty drop to zero. Never excludes a surface.
   */
  walkingFallback: boolean
  walkingWeightM: number
  /** Favour doors holding an ingredient of the current recipe step by `taskBonusM`. */
  taskHint: boolean
  taskBonusM: number
}

/** What a visibility check does to a blocked surface. */
export type OcclusionMode = 'off' | 'penalise' | 'exclude'

export interface TrackingParams {
  /** Detections below this confidence are discarded before tracking. */
  minConfidence: number
  /** α-β filter gains. */
  alpha: number
  beta: number
  /** Coast for this long without detections before dropping the track. */
  coastMs: number
  /** Floor contact offset applied away from the camera to the bbox bottom point. */
  footOffsetM: number
}

/** Surface id of the wall band in raster mappings and content. */
export const WALL_SURFACE_ID = 'WALL'

/**
 * A wide band of wall (e.g. the backsplash) mapped once as a whole. The recipe
 * shows in a fixed-aspect window that glides along it to follow the operator.
 */
export interface WallSurfaceSpec {
  wall: WallId
  /** Start of the mapped band along the wall, metres (as cabinet offsets). */
  offset: number
  width: number
  /** Bottom and top of the band above the floor, metres. The window fills this height. */
  bottom: number
  top: number
  /** Window width ÷ height. */
  aspect: number
}

/** Where recipe content goes: the cabinet doors, or a window on the wall band. */
export type ProjectionTarget = 'doors' | 'wall'

export interface KitchenConfig {
  version: number
  name: string
  /** Inner room dimensions. */
  room: { width: number; depth: number; height: number }
  cabinets: CabinetSpec[]
  appliances: ApplianceSpec[]
  countertops: CountertopSpec[]
  camera: CameraSpec
  projector: ProjectorSpec
  floorCalibration: FloorCalibrationPoint[]
  /** True once the floor markers were placed on a real camera image (guided setup or by hand). */
  floorCalibrationMeasured?: boolean
  surfaceWarps: SurfaceWarp[]
  /** Measured corners for a fixed projector, independent of the modelled door warp. */
  rasterMappings?: RasterMapping[]
  /** Wall band for the gliding recipe window. */
  wallSurface?: WallSurfaceSpec
  /** Defaults to `doors`. */
  projectionTarget?: ProjectionTarget
  selection: SelectionParams
  tracking: TrackingParams
  /** Fraction of the door face reserved as margin on each side. */
  surfaceMargin: number
  environment: EnvironmentSpec
  occupant: OccupantSpec
}

export interface RasterMapping {
  surfaceId: string
  resolution: ProjectorSpec['resolution']
  /** Projector raster coordinates ordered top-left, top-right, bottom-right, bottom-left. */
  corners: Quad<Pixel>
}
