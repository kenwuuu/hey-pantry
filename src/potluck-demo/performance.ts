import { create } from 'zustand'
import { animations } from '../animation/effects'
import { playAnimation, stopAnimation } from '../animation/playback'
import { readAloud, stopReadingRecipe } from '../state/recipeSpeech'
import { playRecording, stopRecording } from './recordings'
import { BEATS, FADE_MS, GRID_LEVEL, GRID_SETTLE_MS, SWEEP_PASSES, SWEEP_TARGET, VISUAL_IDS, type VisualId } from './script'

type Levels = Record<VisualId, number>

export type Voice = 'recorded' | 'browser'

interface PotluckState {
  /** Who speaks the kitchen's lines. Not saved: a reload goes back to the recordings. */
  voice: Voice
  /** Index into `FONTS` for the ingredient names. */
  font: number
  /** Near-white doors instead of the dim grid, for a weak projector. The opening is black either way. */
  bright: boolean
  beat: number
  /** Dashboard `performance.now()`, also used when drawing in the projector popup. */
  startedAt: number
  /** When the opening wave started: on entering beat 1. The grid it leaves stays for every later beat. */
  openedAt: number
  /** Visibility of each visual when the beat began, so an early key press never makes one jump. */
  from: Partial<Levels>
}

export const usePotluck = create<PotluckState>()(() => ({ voice: 'recorded', font: 0, bright: true, beat: 0, startedAt: 0, openedAt: 0, from: {} }))

/** Visibility of every visual, 0 to 1, at a moment in the current beat. */
export function levelsAt({ voice, beat, startedAt, from }: PotluckState, now: number): Levels {
  const { fadeMs = FADE_MS, holdMs = 0, recordedShow } = BEATS[beat]
  const show = (voice === 'recorded' && recordedShow) || BEATS[beat].show || {}
  return Object.fromEntries(VISUAL_IDS.map((id) => {
    const start = from[id] ?? 0
    const target = id in show ? 1 : 0
    const progress = Math.min(1, Math.max(0, (now - startedAt - (show[id] ?? holdMs)) / fadeMs))
    return [id, start + (target - start) * progress]
  })) as Levels
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** Visibility of the grid and waves: black at beat 0, lit from beat 1, faded out with the ending. */
export function stageAt({ beat, startedAt }: PotluckState, now: number): number {
  if (beat === 0) return 0
  if (beat < BEATS.length - 1) return 1
  const { holdMs = 0, fadeMs = FADE_MS } = BEATS[beat]
  return 1 - clamp01((now - startedAt - holdMs) / fadeMs)
}

/** Visibility of the voice visual: on before the first press, so the person's voice moves it, until the ending. */
export const voiceLevelAt = (state: PotluckState, now: number): number => state.beat === 0 ? 1 : stageAt(state, now)

/** Grid brightness: full while the opening wave lays it down, then settling. */
export function gridLevel(sinceOpeningMs: number): number {
  return 1 - (1 - GRID_LEVEL) * clamp01((sinceOpeningMs - animations.wave.durationMs) / GRID_SETTLE_MS)
}

let sweepTimer: ReturnType<typeof setTimeout> | undefined

function silence() {
  clearTimeout(sweepTimer)
  stopReadingRecipe()
  stopRecording()
  stopAnimation()
}

function sweep(passes: number) {
  playAnimation({ id: 'wave', target: SWEEP_TARGET })
  if (passes > 1) sweepTimer = setTimeout(() => sweep(passes - 1), animations.wave.durationMs)
}

function enter(beat: number) {
  silence()
  const now = performance.now()
  // Beat 0 drops to just the voice visual at once; other beats fade from whatever is showing.
  if (beat === 1) usePotluck.setState({ openedAt: now })
  usePotluck.setState({ beat, startedAt: now, from: beat === 0 ? {} : levelsAt(usePotluck.getState(), now) })
  const { kitchen, recording, sweep: sweeps } = BEATS[beat]
  if (sweeps) sweep(SWEEP_PASSES)
  if (recording && usePotluck.getState().voice === 'recorded') playRecording(recording)
  else if (kitchen) readAloud(kitchen)
}

export const resetBeat = () => enter(0)
/** Each voice is its own take, so switching starts the script over. */
export function setVoice(voice: Voice) {
  if (voice === usePotluck.getState().voice) return
  usePotluck.setState({ voice })
  resetBeat()
}
export function nextBeat() {
  const { beat } = usePotluck.getState()
  if (beat < BEATS.length - 1) enter(beat + 1)
}
export function previousBeat() {
  const { beat } = usePotluck.getState()
  if (beat > 0) enter(beat - 1)
}
