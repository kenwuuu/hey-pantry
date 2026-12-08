/**
 * Shared geometric primitives.
 *
 * KITCHEN FRAME (K) — every physical quantity in the contracts uses it:
 *   origin  floor level, at the back-left corner of the kitchen
 *   +X      along the back (counter) wall, to the right when facing it
 *   +Y      away from the back wall, into the room
 *   +Z      up
 *   units   metres, radians, milliseconds
 *
 * This is the frame a floor plan is read in (back wall at the top, X to the
 * right), which makes it left-handed. Code that needs a "right" vector derives
 * it as cross(up, forward); see spatial/camera.ts.
 *
 * The renderer converts to three.js (Y-up) via spatial/frames.ts. No other
 * module should be aware of that conversion.
 */

export interface Vec2 {
  x: number
  y: number
}

export interface Vec3 {
  x: number
  y: number
  z: number
}

/** Image-space pixel coordinate (origin top-left, +u right, +v down). */
export interface Pixel {
  u: number
  v: number
}

/** Axis-aligned box in the kitchen frame. */
export interface Box3 {
  min: Vec3
  max: Vec3
}

/** 3x3 row-major matrix, used for homographies. */
export type Mat3 = [number, number, number, number, number, number, number, number, number]

/** Quadrilateral, corners ordered TL, TR, BR, BL. */
export type Quad<T> = [T, T, T, T]
