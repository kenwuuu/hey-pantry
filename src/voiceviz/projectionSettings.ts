import { create } from 'zustand'
import type { KitchenConfig } from '../contracts/kitchen'
import { rasterMappingFor } from '../spatial/rasterMapping'
import { canProject } from '../spatial/surfaces'
import { VISUALIZERS } from './visualizers'

/**
 * Where and how voice feedback is projected. The cabinet is chosen here and
 * stays put: it never follows the person's position.
 */
export interface VoiceProjection {
  enabled: boolean
  /** Cabinet to project on; null means the first mapped cabinet. */
  cabinetId: string | null
  /** Visualizer id from VISUALIZERS. */
  visual: string
  /** 'fade' hides the visual when nobody is talking; 'heartbeat' keeps it alive at rest. */
  idle: 'fade' | 'heartbeat'
}

export const DEFAULT_VOICE_PROJECTION: VoiceProjection = { enabled: true, cabinetId: null, visual: 'ribbon', idle: 'fade' }

const KEY = 'heypantry.voiceProjection.v1'

function load(): VoiceProjection {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return {
      enabled: typeof saved?.enabled === 'boolean' ? saved.enabled : DEFAULT_VOICE_PROJECTION.enabled,
      cabinetId: typeof saved?.cabinetId === 'string' ? saved.cabinetId : null,
      visual: VISUALIZERS.some((v) => v.id === saved?.visual) ? saved.visual : DEFAULT_VOICE_PROJECTION.visual,
      idle: saved?.idle === 'heartbeat' ? 'heartbeat' : 'fade',
    }
  } catch {
    return { ...DEFAULT_VOICE_PROJECTION }
  }
}

export const useVoiceProjection = create<VoiceProjection>()(() => load())

useVoiceProjection.subscribe((state) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // Settings still apply for this session without storage.
  }
})

/** Cabinets that can show voice feedback, and whether each has projector corners mapped. */
export function voiceCabinets(cfg: KitchenConfig) {
  return cfg.cabinets.filter(canProject).map((c) => ({ id: c.id, label: c.label, mapped: !!rasterMappingFor(cfg, c.id) }))
}

/** The cabinet voice feedback goes to: the chosen one if it is mapped, else the first mapped one. */
export function voiceTarget(cfg: KitchenConfig, cabinetId: string | null) {
  const all = voiceCabinets(cfg)
  const chosen = all.find((c) => c.id === cabinetId)
  if (chosen) return chosen.mapped ? chosen : null
  return all.find((c) => c.mapped) ?? null
}
