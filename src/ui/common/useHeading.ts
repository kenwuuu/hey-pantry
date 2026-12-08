import { useApp } from '../../state/store'

/**
 * The tracked operator's facing, quantised (default 15°) so floor maps that
 * depend on it are recomputed only when it meaningfully changes. Null if unknown.
 */
export function useQuantisedHeading(stepDeg = 15): number | null {
  return useApp((s) => {
    const h = s.frame?.track.heading
    if (h === null || h === undefined || !s.frame?.track.position) return null
    const step = (stepDeg * Math.PI) / 180
    return Math.round(h / step) * step
  })
}

/** Facing confidence rounded to 0.1, for the same purpose. */
export function useQuantisedHeadingConfidence(): number {
  return useApp((s) => Math.round((s.frame?.track.headingConfidence ?? 0) * 10) / 10)
}
