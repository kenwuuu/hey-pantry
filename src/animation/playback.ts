import { useMemo } from 'react'
import { create } from 'zustand'
import type { KitchenConfig } from '../contracts/kitchen'
import { animations, type AnimationId } from './effects'
import { targetSurfaces, type AnimationTarget } from './surfaces'

export interface AnimationCue {
  id: AnimationId
  target: AnimationTarget
}

interface Playback extends AnimationCue {
  startedAt: number
}

export const useAnimation = create<{ playback: Playback | null }>()(() => ({ playback: null }))
let endTimer: ReturnType<typeof setTimeout> | undefined

export function stopAnimation() {
  clearTimeout(endTimer)
  useAnimation.setState({ playback: null })
}

export function playAnimation(cue: AnimationCue) {
  clearTimeout(endTimer)
  useAnimation.setState({ playback: { ...cue, startedAt: performance.now() } })
  endTimer = setTimeout(stopAnimation, animations[cue.id].durationMs)
}

export function useAnimationSurfaces(config: KitchenConfig) {
  const playback = useAnimation((state) => state.playback)
  const surfaces = useMemo(() => playback ? targetSurfaces(config, playback.target) : [], [config, playback])
  return { playback, surfaces }
}
