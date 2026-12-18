import type { AnimationCue } from '../animation/playback'
import { animationSurfaces } from '../animation/surfaces'
import type { KitchenConfig } from '../contracts/kitchen'
import type { ParsedIntent } from '../contracts/voice'

export function animationCommand(intent: ParsedIntent, config: KitchenConfig): { cue: AnimationCue; action: string } | { detail: string } {
  const surfaces = animationSurfaces(config)
  if (intent.name === 'animation.trace') {
    if (!surfaces.some(({ kind }) => kind === 'cabinet')) return { detail: 'There are no cabinets to trace.' }
    if (intent.slots.mode === 'individual') {
      return { cue: { id: 'cabinet-trace-individual', target: { kind: 'cabinets' } }, action: 'Tracing individual cabinets' }
    }
    return { cue: { id: 'cabinet-trace', target: { kind: 'cabinets' } }, action: 'Tracing the cabinets' }
  }
  const effect = intent.name === 'animation.ripple' ? 'ripple' : 'wave'
  const hold = intent.slots.mode === 'hold'
  const id = hold ? `${effect}-hold` as const : effect
  const suffix = hold ? ' and holding the projection' : ''
  const target = String(intent.slots.surface ?? 'cabinets')
  const projectable = surfaces.filter((surface) => surface.projectable)
  if (/^(?:all (?:the )?)?cabinets$/.test(target)) {
    if (!projectable.some(({ kind }) => kind === 'cabinet')) return { detail: 'There are no projectable cabinets.' }
    return { cue: { id, target: { kind: 'cabinets', projectableOnly: true } }, action: `Playing a ${effect} across the cabinets${suffix}` }
  }
  const normalized = target.toLowerCase().replace(/\s/g, '')
  const matches = projectable.filter(({ id, label }) => [id, label].some((value) => value.toLowerCase().replace(/\s/g, '') === normalized))
  if (matches.length !== 1) {
    return { detail: matches.length ? `Multiple projection surfaces match ${target}.` : `No projectable surface matches ${target}.` }
  }
  const [surface] = matches
  return { cue: { id, target: { kind: 'surfaces', ids: [surface.id] } }, action: `Playing a ${effect} on ${surface.label}${suffix}` }
}
