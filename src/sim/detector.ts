import type { Vec2 } from '../contracts/geometry'
import type { Detection } from '../contracts/telemetry'
import { type CameraModel, projectPoint } from '../spatial/camera'
import { clamp, v3 } from '../spatial/vec'
import { fbm } from './noise'

/**
 * Synthesises what a person detector would report for a body at `pos`.
 * The body is a cylinder; its silhouette is projected through the camera
 * model, clipped to the sensor, then perturbed by smooth noise whose
 * amplitude grows with motion (blur) and distance (fewer pixels).
 */
export function synthesiseDetection(
  cam: CameraModel,
  pos: Vec2,
  speed: number,
  body: { height: number; radius: number },
  tMs: number,
  heading: number,
): Detection | null {
  const pts: { u: number; v: number }[] = []
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2
    const x = pos.x + Math.cos(a) * body.radius
    const y = pos.y + Math.sin(a) * body.radius
    for (const z of [0, body.height * 0.55, body.height]) {
      const p = projectPoint(cam, v3(x, y, z))
      if (p) pts.push(p)
    }
  }
  if (pts.length < 8) return null
  let u0 = Math.min(...pts.map((p) => p.u))
  let v0 = Math.min(...pts.map((p) => p.v))
  let u1 = Math.max(...pts.map((p) => p.u))
  let v1 = Math.max(...pts.map((p) => p.v))
  const fullArea = Math.max(1, (u1 - u0) * (v1 - v0))
  const { width: W, height: H } = cam.spec.resolution
  const cu0 = clamp(u0, 0, W)
  const cu1 = clamp(u1, 0, W)
  const cv0 = clamp(v0, 0, H)
  const cv1 = clamp(v1, 0, H)
  const visibleFraction = Math.max(0, (cu1 - cu0) * (cv1 - cv0)) / fullArea
  if (visibleFraction < 0.3) return null

  const pxHeight = v1 - v0
  const s = tMs / 1000
  const sigma = 1.2 + pxHeight * 0.006 + speed * 4
  u0 = cu0 + fbm(21, s * 4) * sigma
  u1 = cu1 + fbm(22, s * 4) * sigma
  v0 = cv0 + fbm(23, s * 4) * sigma
  v1 = cv1 + fbm(24, s * 4) * sigma * 0.8

  const sizeTerm = clamp((pxHeight - 50) / 220, 0, 1)
  const confidence = clamp(0.5 + 0.43 * sizeTerm * visibleFraction - 0.07 * speed + fbm(25, s * 1.5) * 0.025, 0.05, 0.995)
  return { bbox: { u0, v0, u1, v1 }, confidence, classLabel: 'person', visibleFraction, facing: synthesiseFacing(cam, pos, heading, visibleFraction, sizeTerm, s) }
}

/**
 * What a 2D pose model (COCO-17 keypoints) reports for torso yaw, seen from a
 * single elevated camera. This is body facing, not head or eye gaze.
 *
 *  - Yaw comes from the shoulder/hip line projected to the floor. It is best
 *    conditioned when the torso is square to the camera (front or back) and
 *    collapses in profile, where the shoulders overlap.
 *  - Front vs. back is resolved by whether face keypoints are visible. From
 *    behind (the usual case here: the camera is behind someone working at the
 *    back counter) that cue is just "no face", and left/right shoulder labels
 *    swap more often, producing 180° flips.
 *  - Confidence follows: square-on and large in frame is good, profile and
 *    small/partly visible is poor.
 */
function synthesiseFacing(cam: CameraModel, pos: Vec2, heading: number, visible: number, sizeTerm: number, s: number): Detection['facing'] {
  // bearing from person to camera: cos(heading - that) = 1 → facing the camera
  const toCam = Math.atan2(cam.spec.position.y - pos.y, cam.spec.position.x - pos.x)
  const rel = heading - toCam
  const profile = Math.abs(Math.sin(rel)) // 1 = side-on
  const away = Math.cos(rel) < 0 // face not visible
  const sigmaDeg = (away ? 14 : 9) + 22 * profile
  let yaw = heading + fbm(31, s * 1.3) * ((sigmaDeg * Math.PI) / 180) * 1.6
  const flipP = profile > 0.8 ? 0.45 : away ? 0.62 : 0.75 // fbm threshold: lower = more frequent
  if (fbm(32, s * 0.9) > flipP) yaw += Math.PI
  // the shoulder line stays readable at moderate obliquity; only near-profile really hurts
  const confidence = clamp((0.92 - 0.55 * profile ** 3 - (away ? 0.1 : 0)) * visible * (0.55 + 0.45 * sizeTerm) + fbm(33, s) * 0.03, 0.05, 0.97)
  return { yawRad: Math.atan2(Math.sin(yaw), Math.cos(yaw)), confidence }
}
