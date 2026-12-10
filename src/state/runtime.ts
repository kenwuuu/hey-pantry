import { isGathering, recipeDefinition } from '../config/recipe'
import type { DataProvider, ProviderKind } from '../contracts/provider'
import { taskSurfaceIds } from '../inventory/taskSurfaces'
import { HttpInventoryRepository, LocalInventoryRepository, type InventoryRepository } from '../inventory/repository'
import { HardwareProvider } from '../providers/HardwareProvider'
import { SimulationProvider } from '../sim/SimulationProvider'
import { history } from './history'
import { app, useApp } from './store'

/**
 * Owns the active provider and the inventory repository, and wires provider
 * output into application state. Swapping simulation for hardware is a call
 * to `startProvider('hardware')`; nothing downstream changes.
 */
const localRepo = new LocalInventoryRepository()
export let inventoryRepo: InventoryRepository = localRepo

/** ws://host:8000/ws/telemetry → http://host:8000 */
export function httpBaseFromWs(url: string): string {
  try {
    const u = new URL(url)
    return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`
  } catch {
    return 'http://localhost:8000'
  }
}

export function resetLocalInventory() {
  localRepo.reset()
  void reloadInventory()
}

let provider: DataProvider | null = null
let surfaceIndex: Map<string, number> = new Map()

export function getProvider() {
  return provider
}

export async function reloadInventory() {
  const items = await inventoryRepo.list()
  app.set((s) => ({ inventory: items, inventoryVersion: s.inventoryVersion + 1 }))
}

export function startProvider(kind: ProviderKind) {
  provider?.stop()
  history.clear()
  const s = app.get()
  inventoryRepo = kind === 'simulation' ? localRepo : new HttpInventoryRepository(httpBaseFromWs(s.liveUrl))
  provider = kind === 'simulation' ? new SimulationProvider(inventoryRepo) : new HardwareProvider(s.liveUrl)
  const p = provider
  lastTaskKey = null
  app.set({ providerKind: kind, frame: null, recipe: null, faults: [], send: (cmd) => p.send(cmd) })
  p.start(s.config, {
    frame(frame) {
      const cfg = app.get().config
      if (surfaceIndex.size !== cfg.cabinets.length) surfaceIndex = new Map(cfg.cabinets.map((c, i) => [c.id, i]))
      history.push(frame, surfaceIndex.get(frame.selection.activeId ?? '') ?? -1)
      app.set({ frame })
    },
    event: (e) => app.pushEvent(e),
    voice: (v) => app.pushVoice(v),
    recipe: (r) => app.set({ recipe: r }),
    status: (status, detail) => app.set({ providerStatus: status, providerDetail: detail ?? '' }),
    inventoryChanged: () => void reloadInventory(),
  })
  reloadInventory().catch((e) => app.pushEvent({ id: `inv-${Date.now()}`, t: 0, wallMs: Date.now(), kind: 'error', level: 'error', source: 'inventory', message: `Inventory load failed: ${e instanceof Error ? e.message : e}` }))
  if (s.timeScale !== 1) p.send({ type: 'sim.timeScale', scale: s.timeScale })
}

/** The selector's recipe hint: re-send the cabinets of the current step (all ingredients while gathering) whenever step or inventory changes. */
let lastTaskKey: string | null = null
useApp.subscribe((s, prev) => {
  if (!provider || s.providerStatus !== 'running' || !s.recipe) return
  if (s.recipe === prev.recipe && s.inventory === prev.inventory && s.providerStatus === prev.providerStatus && lastTaskKey !== null) return
  const ids = taskSurfaceIds(recipeDefinition(s.recipe), s.recipe.stepIndex, s.inventory, isGathering(s.recipe))
  const key = ids.join(',')
  if (key === lastTaskKey && prev.providerStatus === 'running') return
  lastTaskKey = key
  provider.send({ type: 'selection.context', taskSurfaceIds: ids })
})
