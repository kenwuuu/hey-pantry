import { Html } from '@react-three/drei'
import type { ReactNode } from 'react'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { Box3, Vec3 } from '../../../contracts/geometry'
import { toThree } from '../../../spatial/frames'

export const T = (p: Vec3) => new THREE.Vector3(...toThree(p))

/** Box positioned from a kitchen-frame AABB. */
export function boxTransform(b: Box3): { position: [number, number, number]; size: [number, number, number] } {
  const c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 }
  return { position: toThree(c), size: [b.max.x - b.min.x, b.max.z - b.min.z, b.max.y - b.min.y] }
}

/** Static polyline in kitchen coordinates. */
export function Polyline({ points, color, opacity = 1, dashed = false, width = 1 }: { points: Vec3[]; color: string; opacity?: number; dashed?: boolean; width?: number }) {
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry().setFromPoints(points.map(T))
    return g
  }, [points])
  const line = useMemo(() => {
    const mat = dashed
      ? new THREE.LineDashedMaterial({ color, transparent: opacity < 1, opacity, dashSize: 0.05, gapSize: 0.04, linewidth: width })
      : new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity, linewidth: width })
    const l = new THREE.Line(geom, mat)
    if (dashed) l.computeLineDistances()
    return l
  }, [geom, color, opacity, dashed, width])
  // geometry is rebuilt whenever the points change (up to 30 Hz): release GPU buffers
  useEffect(() => () => geom.dispose(), [geom])
  useEffect(() => () => (line.material as THREE.Material).dispose(), [line])
  return <primitive object={line} />
}

/** Screen-space annotation anchored at a kitchen-frame point. */
export function Label({ at, children, tone = 'dim', className = '', pill = false }: { at: Vec3; children: ReactNode; tone?: 'dim' | 'accent' | 'teal' | 'warn' | 'sim' | 'fg'; className?: string; pill?: boolean }) {
  const color = { dim: 'text-fg-dim', accent: 'text-cyan', teal: 'text-teal', warn: 'text-amber', sim: 'text-violet', fg: 'text-fg' }[tone]
  return (
    <Html position={toThree(at)} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
      <div
        className={`whitespace-nowrap font-mono text-[11px] leading-tight ${color} ${pill ? 'rounded-[3px] border border-current/30 bg-ink-900/80 px-1.5 py-[1px]' : ''} ${className}`}
        style={pill ? undefined : { textShadow: '0 0 4px #04101c, 0 0 8px #04101c' }}
      >
        {children}
      </div>
    </Html>
  )
}
