import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { prepareAnimation } from '../../../animation/canvas'
import { useAnimationSurfaces } from '../../../animation/playback'
import type { AnimationSurface } from '../../../animation/surfaces'
import { toThree } from '../../../spatial/frames'
import { add3, scale3 } from '../../../spatial/vec'
import { useApp } from '../../../state/store'

function makeFace(surface: AnimationSurface, animation: ReturnType<typeof prepareAnimation>) {
  const face = animation.face(surface)
  const lift = scale3(surface.normal, 0.006)
  const positions = surface.corners.flatMap((corner) => toThree(add3(corner, lift)))
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2))
  geometry.setIndex([0, 3, 1, 1, 3, 2])
  const texture = new THREE.CanvasTexture(face.canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = false
  texture.minFilter = THREE.LinearFilter
  return {
    geometry, texture, id: surface.id,
    draw(frame: Parameters<typeof face.draw>[0]) {
      face.draw(frame)
      texture.needsUpdate = true
    },
  }
}

export function Animations() {
  const config = useApp((state) => state.config)
  const { playback, surfaces } = useAnimationSurfaces(config)
  const scene = useMemo(() => {
    if (!playback || !surfaces.length) return null
    const animation = prepareAnimation(playback.id, surfaces)
    return { animation, faces: surfaces.map((surface) => makeFace(surface, animation)) }
  }, [playback, surfaces])

  useEffect(() => () => {
    for (const { geometry, texture } of scene?.faces ?? []) {
      geometry.dispose()
      texture.dispose()
    }
  }, [scene])

  useFrame(() => {
    if (!scene || !playback) return
    const frame = scene.animation.frame(performance.now() - playback.startedAt)
    if (!frame) return
    for (const face of scene.faces) face.draw(frame)
  })

  return scene?.faces.map(({ id, geometry, texture }) => (
    <mesh key={id} geometry={geometry} renderOrder={4}>
      <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false}
        side={THREE.DoubleSide} blending={THREE.AdditiveBlending} />
    </mesh>
  ))
}
