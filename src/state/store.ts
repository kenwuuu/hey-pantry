import { create } from 'zustand'
import { createDefaultKitchen, normaliseConfig } from '../config/defaultKitchen'
import { loadProjectionStyle, saveProjectionStyle, type ProjectionStyle } from '../config/projectionStyle'
import type { EventKind, SystemEvent } from '../contracts/events'
import type { InventoryItem } from '../contracts/inventory'
import type { KitchenConfig, RasterMapping } from '../contracts/kitchen'
import type { FaultId, ProviderCommand, ProviderKind, ProviderStatus } from '../contracts/provider'
import type { RecipeProgress } from '../contracts/recipe'
import type { TelemetryFrame } from '../contracts/telemetry'
import type { VoiceCommand } from '../contracts/voice'
import type { RecipeLocations } from '../voice/recipeLocations'

export type ModuleId = 'twin' | 'vision' | 'proximity' | 'projection' | 'voice' | 'inventory' | 'health' | 'kitchen' | 'calibration'

export type Units = 'metric' | 'imperial'
const UNITS_KEY = 'heypantry.units'
/** Panels that can fill the browser window. */
export type PanelId = 'twin' | 'camera' | 'raster'

const CALLOUT_KEY = 'heypantry.operatorCalloutMinimized'

export type LayerId = 'grid' | 'annotations' | 'cameraFov' | 'coverage' | 'frustum' | 'trail' | 'zones' | 'proximity' | 'labels' | 'truth'

export type ViewPreset = 'iso' | 'top' | 'front' | 'side' | 'camera' | 'projector'

export const MAX_EVENTS = 800
export const MAX_VOICE = 120

const CONFIG_KEY = 'heypantry.config.v1'
export const launchInLive = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('live') === '1'

function loadConfig(): KitchenConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (raw) {
      // fills parameters added after the config was saved
      const cfg = normaliseConfig(JSON.parse(raw))
      if (cfg) return cfg
    }
  } catch {
    /* fall through to defaults */
  }
  return createDefaultKitchen()
}

function persistConfig(config: KitchenConfig) {
  useApp.setState({ config })
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config))
  } catch {
    /* ignore */
  }
}

export interface AppState {
  config: KitchenConfig
  providerKind: ProviderKind
  providerStatus: ProviderStatus
  providerDetail: string
  liveUrl: string
  frame: TelemetryFrame | null
  events: SystemEvent[]
  voice: VoiceCommand[]
  recipe: RecipeProgress | null
  recipeLocations: RecipeLocations | null
  projectionStyle: ProjectionStyle
  inventory: InventoryItem[]
  inventoryVersion: number

  module: ModuleId
  layers: Record<LayerId, boolean>
  view: { preset: ViewPreset; nonce: number }
  /** Cabinet whose contents are revealed (click in the twin or the inventory). */
  focusCabinetId: string | null
  eventFilter: Record<EventKind, boolean>
  timeScale: number
  /** Faults currently injected into the simulator. */
  faults: FaultId[]
  /** Calibration: marker currently selected for editing. */
  calibrationMarkerId: string | null
  /** Guided floor setup: the next click in the camera image places this marker. */
  floorPickId: string | null
  /** Panel filling the browser window, if any. */
  maximized: PanelId | null
  /** Surface selected for projector-to-surface calibration. */
  calibrationSurfaceId: string | null
  /** Drag-to-place editing of cabinets, camera and projector in the 3D twin. */
  layoutEdit: boolean
  /** Configs before each committed layout drag, newest last. */
  layoutUndo: KitchenConfig[]
  /** What the layout editor is hovering or dragging, for the HUD. */
  layoutReadout: { title: string; lines: string[]; warn?: string; dragging: boolean } | null

  /** Display units for lengths in the kitchen spec editor (config is always metres). */
  units: Units
  /** Floating operator callout in the 3D view collapsed to a pill (the sidebar keeps the numbers). */
  operatorCalloutMinimized: boolean

  /** Bound by the provider runtime. */
  send: (cmd: ProviderCommand) => void
}

export const useApp = create<AppState>()(() => ({
  config: loadConfig(),
  providerKind: 'simulation',
  providerStatus: 'idle',
  providerDetail: '',
  liveUrl: launchInLive ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws/telemetry` : 'ws://localhost:8000/ws/telemetry',
  frame: null,
  events: [],
  voice: [],
  recipe: null,
  recipeLocations: null,
  projectionStyle: loadProjectionStyle(),
  inventory: [],
  inventoryVersion: 0,
  module: 'twin',
  layers: { grid: true, annotations: true, cameraFov: true, coverage: false, frustum: true, trail: true, zones: false, proximity: true, labels: true, truth: true },
  view: { preset: 'iso', nonce: 0 },
  focusCabinetId: null,
  eventFilter: { coord: true, transition: true, command: true, tracking: true, calibration: true, system: true, error: true },
  timeScale: 1,
  faults: [],
  calibrationMarkerId: null,
  floorPickId: null,
  maximized: null,
  calibrationSurfaceId: null,
  layoutEdit: false,
  layoutUndo: [],
  layoutReadout: null,
  units: (() => {
    try {
      return localStorage.getItem(UNITS_KEY) === 'imperial' ? 'imperial' : 'metric'
    } catch {
      return 'metric'
    }
  })(),
  operatorCalloutMinimized: (() => {
    try {
      return localStorage.getItem(CALLOUT_KEY) === '1'
    } catch {
      return false
    }
  })(),
  send: () => {},
}))

export const app = {
  get: useApp.getState,
  set: useApp.setState,
  setModule(module: ModuleId) {
    const patch: Partial<AppState> = { module, maximized: null }
    // modules switch on the layers they are about
    const layers = { ...useApp.getState().layers }
    if (module === 'proximity') {
      layers.zones = true
      layers.proximity = true
    }
    if (module === 'vision' || module === 'calibration' || module === 'kitchen') layers.cameraFov = true
    if (module === 'kitchen') layers.frustum = true
    if (module === 'projection') layers.frustum = true
    patch.layers = layers
    useApp.setState(patch)
  },
  toggleLayer(id: LayerId) {
    const layers = { ...useApp.getState().layers }
    layers[id] = !layers[id]
    useApp.setState({ layers })
  },
  setView(preset: ViewPreset) {
    useApp.setState((s) => ({ view: { preset, nonce: s.view.nonce + 1 } }))
  },
  /** Persists, applies locally and forwards to the provider. */
  setConfig(config: KitchenConfig) {
    persistConfig(config)
    useApp.getState().send({ type: 'config.update', config })
  },
  setRasterMappings(rasterMappings: RasterMapping[]) {
    persistConfig({ ...useApp.getState().config, rasterMappings })
    useApp.getState().send({ type: 'projection.rasterMappings', mappings: rasterMappings })
  },
  /** Live preview while dragging: updates what is drawn, without persisting or notifying the provider. */
  previewConfig(config: KitchenConfig) {
    useApp.setState({ config })
  },
  /** Ends a layout drag: persist + apply, remembering `before` for undo. */
  commitLayout(config: KitchenConfig, before: KitchenConfig) {
    useApp.setState((s) => ({ layoutUndo: [...s.layoutUndo.slice(-49), before] }))
    app.setConfig(config)
  },
  undoLayout(): boolean {
    const stack = useApp.getState().layoutUndo
    const prev = stack[stack.length - 1]
    if (!prev) return false
    useApp.setState({ layoutUndo: stack.slice(0, -1) })
    app.setConfig(prev)
    return true
  },
  setLayoutEdit(on: boolean) {
    useApp.setState({ layoutEdit: on, layoutReadout: null })
  },
  setOperatorCalloutMinimized(minimized: boolean) {
    useApp.setState({ operatorCalloutMinimized: minimized })
    try {
      localStorage.setItem(CALLOUT_KEY, minimized ? '1' : '0')
    } catch {
      /* ignore */
    }
  },
  setUnits(units: Units) {
    useApp.setState({ units })
    try {
      localStorage.setItem(UNITS_KEY, units)
    } catch {
      /* ignore */
    }
  },
  setProjectionStyle(style: ProjectionStyle) {
    useApp.setState({ projectionStyle: style })
    saveProjectionStyle(style)
  },
  resetConfig() {
    app.setConfig(createDefaultKitchen())
  },
  pushEvent(e: SystemEvent) {
    useApp.setState((s) => {
      const events = s.events.length >= MAX_EVENTS ? s.events.slice(s.events.length - MAX_EVENTS + 1) : s.events.slice()
      events.push(e)
      return { events }
    })
  },
  pushVoice(v: VoiceCommand) {
    useApp.setState((s) => ({ voice: [...s.voice.slice(-(MAX_VOICE - 1)), v] }))
  },
}
