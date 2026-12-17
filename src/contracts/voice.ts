export type IntentName =
  | 'recipe.next'
  | 'recipe.previous'
  | 'recipe.repeat'
  | 'recipe.goto'
  | 'recipe.gather'
  | 'recipe.ingredientLocations'
  | 'animation.trace'
  | 'animation.wave'
  | 'animation.ripple'
  | 'inventory.add'
  | 'inventory.use'
  | 'inventory.locate'
  | 'projection.pin'
  | 'projection.release'
  | 'lights.set'
  | 'unknown'

export interface ParsedIntent {
  name: IntentName
  /** Slot values extracted from the utterance. */
  slots: Record<string, string | number>
  /** Parser confidence, 0–1. */
  confidence: number
}

export type CommandStatus = 'executed' | 'failed' | 'rejected' | 'pending'

export interface VoiceCommand {
  id: string
  t: number
  wallMs: number
  /** Raw transcript. */
  transcript: string
  /** ASR confidence, when the input reported one. */
  asrConfidence: number | null
  intent: ParsedIntent
  /** Human-readable description of what the system did. */
  action: string
  status: CommandStatus
  /** Failure or rejection detail. */
  detail?: string
  /** End-to-end handling time, ms. */
  latencyMs: number
}
