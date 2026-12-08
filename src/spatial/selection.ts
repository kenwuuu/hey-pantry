import type { SelectionParams } from '../contracts/kitchen'
import type { ProximityEntry, SelectionState } from '../contracts/telemetry'
import { bestCandidate } from './proximity'

export interface SelectionTransition {
  from: string | null
  to: string | null
  reason: 'dwell' | 'pin' | 'release' | 'lost-eligibility' | 'initial'
  marginM: number
  dwellMs: number
}

export const initialSelection = (): SelectionState => ({
  activeId: null,
  candidateId: null,
  phase: 'idle',
  dwellMs: 0,
  marginM: 0,
  pinnedId: null,
  highlightId: null,
})

/**
 * Surface selector with hysteresis and dwell.
 *
 *  - A candidate is only considered if it beats the active surface by
 *    `hysteresisM` in score (distance + facing penalty). Inside the band,
 *    nothing happens.
 *  - It must remain the qualifying candidate for `dwellMs` before switching;
 *    any change of candidate resets the timer.
 *  - If the active surface becomes ineligible, the best candidate takes over
 *    after the same dwell (so a brief tracking glitch does not move content).
 *  - A pinned surface overrides everything until released.
 *
 * Pure: (state, proximity, params, dt) → (state, transition?).
 */
export function stepSelection(
  prev: SelectionState,
  entries: ProximityEntry[],
  params: SelectionParams,
  dtMs: number,
): { state: SelectionState; transition: SelectionTransition | null } {
  const s: SelectionState = { ...prev }

  if (s.pinnedId) {
    const transition = s.activeId !== s.pinnedId ? { from: s.activeId, to: s.pinnedId, reason: 'pin' as const, marginM: 0, dwellMs: 0 } : null
    s.activeId = s.pinnedId
    s.candidateId = s.pinnedId
    s.phase = 'holding'
    s.dwellMs = 0
    s.marginM = 0
    return { state: s, transition }
  }

  const best = bestCandidate(entries)
  const active = entries.find((e) => e.surfaceId === s.activeId) ?? null

  if (!best) {
    s.candidateId = null
    s.marginM = 0
    s.dwellMs = 0
    s.phase = s.activeId ? 'holding' : 'idle'
    return { state: s, transition: null }
  }

  if (!s.activeId) {
    s.activeId = best.surfaceId
    s.candidateId = best.surfaceId
    s.phase = 'holding'
    s.dwellMs = 0
    return { state: s, transition: { from: null, to: best.surfaceId, reason: 'initial', marginM: 0, dwellMs: 0 } }
  }

  const activeEligible = !!active?.eligible
  const qualifies =
    best.surfaceId !== s.activeId &&
    (!activeEligible || (active ? active.scoreM - best.scoreM >= params.hysteresisM : true))
  s.marginM = active && Number.isFinite(active.scoreM) ? active.scoreM - best.scoreM : Infinity

  if (!qualifies) {
    s.candidateId = best.surfaceId
    s.dwellMs = 0
    s.phase = 'holding'
    return { state: s, transition: null }
  }

  if (s.candidateId !== best.surfaceId || s.phase !== 'dwell') {
    s.candidateId = best.surfaceId
    s.dwellMs = 0
    s.phase = 'dwell'
  }
  s.dwellMs += dtMs

  if (s.dwellMs >= params.dwellMs) {
    const transition: SelectionTransition = {
      from: s.activeId,
      to: best.surfaceId,
      reason: activeEligible ? 'dwell' : 'lost-eligibility',
      marginM: s.marginM,
      dwellMs: s.dwellMs,
    }
    s.activeId = best.surfaceId
    s.phase = 'holding'
    s.dwellMs = 0
    return { state: s, transition }
  }
  return { state: s, transition: null }
}
