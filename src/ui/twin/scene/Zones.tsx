import { useEffect, useMemo } from 'react'
import { projectableSurfaces } from '../../../spatial/surfaces'
import { computeZoneMap } from '../../../spatial/zones'
import { useApp } from '../../../state/store'
import { surfaceColor } from '../../common/theme'
import { useQuantisedHeading, useQuantisedHeadingConfidence } from '../../common/useHeading'
import { useTaskSurfaceIds } from '../../common/useTask'
import { hexRgb, makeFloorTexture } from './floorTexture'

/**
 * Floor map of the selection policy: which surface wins where (tint), the
 * hysteresis band between neighbours (amber), and where the active surface
 * would be retained (brighter tint of its colour). Evaluated for the operator's
 * current facing, so the map swings as they turn.
 */
export function Zones() {
  const cfg = useApp((s) => s.config)
  const activeId = useApp((s) => s.frame?.selection.activeId ?? null)
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  const heading = useQuantisedHeading()
  const hConf = useQuantisedHeadingConfidence()
  const task = useTaskSurfaceIds()
  const map = useMemo(() => computeZoneMap(cfg, faces, activeId, 0.05, heading, hConf, { taskSurfaceIds: task }), [cfg, faces, activeId, heading, hConf, task])
  const tex = useMemo(() => {
    const colors = map.surfaceIds.map((id) => hexRgb(surfaceColor(cfg.cabinets.findIndex((c) => c.id === id))))
    const activeIdx = map.surfaceIds.indexOf(activeId ?? '')
    return makeFloorTexture(map.cols, map.rows, (c, r) => {
      const i = r * map.cols + c
      const o = map.owner[i]
      if (o === 255) return null
      if (map.band[i]) {
        // diagonal hatch inside the hysteresis band
        return (c + r) % 4 < 2 ? [245, 185, 66, 70] : [245, 185, 66, 22]
      }
      const [R, G, B] = colors[o]
      const retained = map.retain[i] && activeIdx >= 0
      return retained && o === activeIdx ? [R, G, B, 64] : [R, G, B, 30]
    })
  }, [map, cfg.cabinets, activeId])
  useEffect(() => () => tex.dispose(), [tex])

  return (
    <mesh rotation-x={-Math.PI / 2} position={[(map.cols * map.cellM) / 2, 0.002, (map.rows * map.cellM) / 2]} renderOrder={1}>
      <planeGeometry args={[map.cols * map.cellM, map.rows * map.cellM]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} />
    </mesh>
  )
}
