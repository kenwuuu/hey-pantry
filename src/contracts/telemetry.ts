import type { Mat3, Pixel, Quad, Vec2, Vec3 } from './geometry'

/** One person detection from the vision pipeline. MEAS. */
export interface Detection {
  /** Bounding box, image pixels. */
  bbox: { u0: number; v0: number; u1: number; v1: number }
  confidence: number
  classLabel: 'person'
  /** Fraction of the projected body inside the frame (0–1). */
  visibleFraction: number
  /**
   * Body facing on the floor, from pose keypoints (shoulder/hip line normal,
   * front/back resolved by face keypoint visibility), mapped through the floor
   * homography. Radians in frame K, atan2(dy, dx). MEAS. Absent if the
   * detector has no pose head.
   */
  facing?: { yawRad: number; confidence: number } | null
  /**
   * Where the body meets the floor, image pixels, from pose keypoints (between
   * the ankles). When present the tracker uses it as is instead of the bottom of
   * the box, which is the near edge of the body.
   */
  foot?: { u: number; v: number } | null
}

export type TrackStatus = 'tentative' | 'confirmed' | 'coasting' | 'lost'

/** Tracker output: the operator's estimated floor position. EST. */
export interface TrackState {
  id: number | null
  status: TrackStatus
  /** Filtered floor position. */
  position: Vec2 | null
  velocity: Vec2 | null
  /** Unfiltered homography projection of this frame's foot point. */
  rawFloor: Vec2 | null
  /** Foot point in image space that was projected. */
  footPixel: Pixel | null
  confidence: number
  ageMs: number
  sinceLastDetectionMs: number
  /** Filtered facing direction, radians in frame K (atan2(dy, dx)). EST. Null until known. */
  heading: number | null
  /** Where the heading came from this frame. */
  headingSource: 'pose' | 'motion' | 'held' | null
  /** 0–1 confidence in `heading`. */
  headingConfidence: number
}

export interface ProximityEntry {
  surfaceId: string
  /** Horizontal distance from operator to the door face segment. DER. */
  distanceM: number
  /** Closest point on the face segment (floor projection). */
  closest: Vec2
  /** Angle between face normal and operator bearing, degrees. */
  viewAngleDeg: number
  /** Projector incidence angle onto the face centre, degrees. */
  incidenceDeg: number
  /**
   * Angle between the operator's facing direction and the bearing to the
   * content centre (or closest point of the face, with `gazeToContent` off), degrees (0 = looking straight at it). NaN when
   * the heading is unknown. DER.
   */
  gazeAngleDeg: number
  /**
   * Selection cost in metre-equivalents: distance (or effective distance) +
   * facing penalty + occlusion penalties − task bonus. Lower wins; hysteresis
   * applies to this. DER.
   */
  scoreM: number
  /**
   * Apparent-size distance: eye → content centre (3D) ÷ √cos θ, metres. The
   * score uses this instead of distanceM when `apparentSize` is on. DER.
   */
  effDistanceM?: number
  /** Fraction of content sample points the operator's eyes can see (1 = unobstructed). DER. */
  visibleFraction?: number
  /** First cabinet/appliance blocking the sightline, if any. DER. */
  blockedBy?: string | null
  /** Fraction of content sample points the operator's body shadows from the projector. DER. */
  shadowFraction?: number
  /** Recipe-step bonus subtracted from the score, metres (0 = none). DER. */
  taskBonusM?: number
  eligible: boolean
  /** Why the surface was excluded, if it was. */
  reason: 'ok' | 'too-far' | 'behind' | 'oblique-view' | 'oblique-throw' | 'outside-raster' | 'unmapped' | 'not-facing' | 'occluded' | 'shadowed' | 'no-track'
}

export type SelectionPhase = 'idle' | 'holding' | 'dwell' | 'switching'

export interface SelectionState {
  /** Surface currently receiving projection. */
  activeId: string | null
  /** Best eligible candidate this frame. */
  candidateId: string | null
  phase: SelectionPhase
  /** Accumulated dwell for the pending candidate, ms. */
  dwellMs: number
  /** Score advantage of the candidate over the active surface, metre-equivalents (positive = better). */
  marginM: number
  /** Set when the operator pinned a surface by voice. */
  pinnedId: string | null
  /** Surface highlighted by an inventory query, cleared after a timeout. */
  highlightId: string | null
}

export interface ProjectorState {
  connected: boolean
  /** Current mount angles, degrees. MEAS (encoder). */
  panDeg: number
  tiltDeg: number
  /** Angles commanded for the active surface. DER. */
  targetPanDeg: number
  targetTiltDeg: number
  slewing: boolean
  /** Shutter closes while slewing so content never smears across the room. */
  shutterOpen: boolean
  surfaceId: string | null
  /** Throw distance to the surface centre, m. DER. */
  throwM: number
  /** Full frustum footprint on the surface plane (kitchen frame). DER. */
  footprint: Quad<Vec3> | null
  /** Door content rectangle (kitchen frame). DER. */
  contentQuad: Quad<Vec3> | null
  /** Content rectangle corners in projector pixels: the pre-warp target. DER. */
  prewarpPixels: Quad<Pixel> | null
  /** Homography: content texture unit square → projector pixels. DER. */
  prewarp: Mat3 | null
  /** Whether the whole door fits inside the projector raster. */
  contentFits: boolean
  /** Projector pixels per centimetre on the door (geometric mean). DER. */
  pxPerCm: number
  /** Illuminance on the door from the projector, lux. DER. */
  projectedLux: number
  /** Projected-to-ambient contrast ratio. DER. */
  contrastRatio: number
  testPattern: TestPattern
}

export type TestPattern = 'none' | 'grid' | 'checker' | 'crosshair' | 'colorbars' | 'focus'

export type LinkState = 'online' | 'degraded' | 'offline'

export interface HealthSample {
  camera: {
    state: LinkState
    fps: number
    /** Inference time per frame, ms. */
    inferenceMs: number
    /** Capture to tracker-output latency, ms. */
    pipelineMs: number
    droppedFrames: number
    exposureMs: number
  }
  projector: { state: LinkState; panelTempC: number; uptimeS: number }
  hue: {
    state: LinkState
    bridgeRttMs: number
    /** Group brightness, 0–1. */
    brightness: number
    on: boolean
    /** Ambient illuminance at the counter, lux. DER from brightness + daylight. */
    ambientLux: number
  }
}

/** Ground truth that only the simulator knows. SIM. */
export interface SimTruth {
  position: Vec3
  velocity: Vec2
  heading: number
  target: Vec2 | null
  scenario: string | null
}

/**
 * The single unit of live telemetry. A provider emits one per vision frame.
 * Optional derived sections are recomputed on the client when a backend omits them.
 */
export interface TelemetryFrame {
  seq: number
  /** Provider clock, ms since session start. */
  t: number
  /** Wall-clock epoch ms. */
  wallMs: number
  detections: Detection[]
  track: TrackState
  proximity: ProximityEntry[]
  selection: SelectionState
  projector: ProjectorState
  health: HealthSample
  truth?: SimTruth
}
