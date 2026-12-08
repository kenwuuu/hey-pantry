import type { Vec3 } from '../contracts/geometry'

/**
 * Kitchen frame → three.js world.
 *
 * The kitchen frame is X right along the back wall, Y into the room, Z up
 * (a left-handed frame that matches how a floor plan is read). three.js is
 * right-handed and Y-up, so swapping Y and Z maps one onto the other: the
 * back wall sits at three z=0 and the room extends toward +z.
 */
export const toThree = (p: Vec3): [number, number, number] => [p.x, p.z, p.y]
export const fromThree = (x: number, y: number, z: number): Vec3 => ({ x, y: z, z: y })
