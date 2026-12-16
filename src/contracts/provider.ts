import type { SystemEvent } from './events'
import type { Vec2 } from './geometry'
import type { KitchenConfig, RasterMapping } from './kitchen'
import type { Recipe, RecipeProgress } from './recipe'
import type { TelemetryFrame, TestPattern } from './telemetry'
import type { VoiceCommand } from './voice'

/** `webcam`: the simulator pipeline fed by a camera and pose model running in this browser. */
export type ProviderKind = 'simulation' | 'hardware' | 'webcam'

export type ProviderStatus = 'idle' | 'connecting' | 'running' | 'disconnected' | 'error'

export interface ProviderCapabilities {
  /** Ground truth and operator movement controls are available. */
  simulation: boolean
  /** Faults can be injected into links for testing. */
  faultInjection: boolean
  /** Typed utterances can be injected into the voice pipeline. */
  utteranceInjection: boolean
}

export type FaultId = 'camera' | 'projector' | 'hue' | 'inference-overload'

/** Commands the UI can send to whichever provider is active. */
export type ProviderCommand =
  /** `preview`: an in-progress edit (e.g. mid-drag); apply it but do not log or persist it. */
  | { type: 'config.update'; config: KitchenConfig; preview?: boolean }
  /** Local projector calibration, used for fixed coverage without a backend update. */
  | { type: 'projection.rasterMappings'; mappings: RasterMapping[] }
  | { type: 'projection.testPattern'; pattern: TestPattern }
  | { type: 'projection.pin'; surfaceId: string | null }
  | { type: 'recipe.setStep'; stepIndex: number }
  | { type: 'recipe.next' | 'recipe.previous' | 'recipe.repeat' }
  /** Go back to collecting ingredients. */
  | { type: 'recipe.gather' }
  | { type: 'recipe.load'; recipe: Recipe }
  | { type: 'voice.utterance'; transcript: string; asrConfidence?: number }
  | { type: 'lights.set'; on: boolean; brightness: number }
  /** Surfaces holding an ingredient of the current recipe step (for the `taskHint` rule). */
  | { type: 'selection.context'; taskSurfaceIds: string[] }
  // simulation-only
  | { type: 'sim.setTarget'; target: Vec2 | null }
  | { type: 'sim.teleport'; position: Vec2 }
  | { type: 'sim.setVelocity'; velocity: Vec2 }
  /** Turn the simulated operator: `rate` rad/s while a key is held, or a one-off `delta` rad. */
  | { type: 'sim.turn'; rate?: number; delta?: number }
  | { type: 'sim.scenario'; scenario: string | null }
  | { type: 'sim.fault'; fault: FaultId; active: boolean }
  | { type: 'sim.timeScale'; scale: number }

export interface ProviderListeners {
  frame(frame: TelemetryFrame): void
  event(event: SystemEvent): void
  voice(command: VoiceCommand): void
  recipe(progress: RecipeProgress): void
  status(status: ProviderStatus, detail?: string): void
  /** Inventory changed on the provider side (e.g. by voice); the UI should re-read the repository. */
  inventoryChanged(): void
}

/**
 * The seam between the workbench and the world. SimulationProvider and
 * HardwareProvider both implement it; the UI never knows which one is active.
 */
export interface DataProvider {
  readonly kind: ProviderKind
  readonly capabilities: ProviderCapabilities
  start(config: KitchenConfig, listeners: ProviderListeners): void
  stop(): void
  send(command: ProviderCommand): void
}
