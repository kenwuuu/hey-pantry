/**
 * WebSocket wire protocol between the FastAPI backend and the workbench.
 * See docs/backend-integration.md. JSON, one envelope per message.
 */
import type { SystemEvent } from './events'
import type { KitchenConfig } from './kitchen'
import type { RecipeProgress } from './recipe'
import type { TelemetryFrame } from './telemetry'
import type { VoiceCommand } from './voice'
import type { ProviderCommand } from './provider'

export const PROTOCOL_VERSION = 1

/**
 * Backend → client. `telemetry` frames may omit `proximity`, `selection` and
 * `projector` geometry; the client derives them with the shared spatial library.
 */
export type ServerMessage =
  | { v: 1; type: 'hello'; backend: string; config?: KitchenConfig }
  | { v: 1; type: 'telemetry'; frame: Partial<TelemetryFrame> & Pick<TelemetryFrame, 'seq' | 't' | 'detections' | 'track' | 'health'> }
  | { v: 1; type: 'event'; event: SystemEvent }
  | { v: 1; type: 'voice'; command: VoiceCommand }
  | { v: 1; type: 'recipe'; progress: RecipeProgress }
  | { v: 1; type: 'inventory.changed' }

/** Client → backend. Simulation-only commands are never sent. */
export type ClientMessage = { v: 1; type: 'command'; command: ProviderCommand }
