import { create } from 'zustand'
import { wallCentreRange, wallWindowTarget } from '../spatial/wallSurface'
import { clamp } from '../spatial/vec'
import { useApp } from './store'

/** Ignore sways smaller than this before the window starts to move, metres. */
const DEADBAND_M = 0.1
/** Time constant of the glide, seconds: ~95 % of the way in 3τ. */
const TAU_S = 0.28
const MAX_SPEED_MPS = 1.6

/**
 * Centre of the recipe window along the wall band. Glides toward the operator,
 * holds still for small sways and while nobody is tracked.
 */
export const useWallWindow = create<{ centre: number | null }>()(() => ({ centre: null }))

let goal: number | null = null
let last = 0
let raf = 0

function step(now: number) {
  raf = 0
  const { config, frame } = useApp.getState()
  const w = config.wallSurface
  if (!w || config.projectionTarget !== 'wall') return
  const dt = Math.min(0.1, (now - (last || now)) / 1000)
  last = now
  const [lo, hi] = wallCentreRange(w)
  let { centre } = useWallWindow.getState()
  const p = frame?.track.position
  if (p) {
    const target = wallWindowTarget(w, p)
    if (goal === null || Math.abs(target - goal) > DEADBAND_M || target === lo || target === hi) goal = target
  }
  if (goal === null) goal = (lo + hi) / 2
  goal = clamp(goal, lo, hi)
  if (centre === null) centre = goal
  else {
    const move = (goal - centre) * (1 - Math.exp(-dt / TAU_S))
    centre = clamp(centre + clamp(move, -MAX_SPEED_MPS * dt, MAX_SPEED_MPS * dt), lo, hi)
  }
  if (Math.abs(centre - (useWallWindow.getState().centre ?? NaN)) > 1e-4 || useWallWindow.getState().centre === null) useWallWindow.setState({ centre })
  // keep animating while there is ground to cover
  if (Math.abs(goal - centre) > 1e-4) raf = requestAnimationFrame(step)
}

function kick() {
  if (!raf && typeof requestAnimationFrame !== 'undefined') {
    last = 0
    raf = requestAnimationFrame(step)
  }
}

// every new frame or config change may move the goal
useApp.subscribe((s, prev) => {
  if (s.config.projectionTarget !== 'wall' || !s.config.wallSurface) return
  if (s.frame !== prev.frame || s.config !== prev.config) kick()
})
