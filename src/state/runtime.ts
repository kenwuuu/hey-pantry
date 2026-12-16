import { isGathering, recipeDefinition } from '../config/recipe'
import type { DataProvider, ProviderCommand, ProviderKind } from '../contracts/provider'
import type { ParsedIntent } from '../contracts/voice'
import { taskSurfaceIds } from '../inventory/taskSurfaces'
import { HttpInventoryRepository, LocalInventoryRepository, type InventoryRepository } from '../inventory/repository'
import { HardwareProvider } from '../providers/HardwareProvider'
import { SimulationProvider } from '../sim/SimulationProvider'
import type { WebcamPose } from '../vision/webcamPose'
import { parseUtterance } from '../voice/parser'
import { describeRecipeLocations, matchRecipes, recipeLocations, type RecipeLocations } from '../voice/recipeLocations'
import { history } from './history'
import { readAloud } from './recipeSpeech'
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

/** The webcam in use, for the camera views to show. */
export let webcam: WebcamPose | null = null
let startToken = 0
let recipeQuestion = 0

async function answerRecipeQuestion(command: Extract<ProviderCommand, { type: 'voice.utterance' }>, intent: ParsedIntent) {
  const request = ++recipeQuestion
  const providerToken = startToken
  const started = performance.now()
  const state = app.get()
  const query = String(intent.slots.recipe)
  const matches = matchRecipes(query, state.recipe ? recipeDefinition(state.recipe) : null)
  let locations: RecipeLocations | null = null
  let reply: string

  if (matches.length > 1) {
    reply = `Which recipe did you mean? I found ${new Intl.ListFormat('en', { type: 'disjunction' }).format(matches.map((recipe) => recipe.title))}.`
  } else if (!matches.length) {
    reply = query === 'this recipe' ? 'There is no active recipe.' : `I couldn't find a recipe called ${query}.`
  } else {
    try {
      const items = await inventoryRepo.list()
      locations = recipeLocations(matches[0], items, state.config)
      reply = describeRecipeLocations(locations)
    } catch {
      reply = 'I couldn’t read the pantry inventory. Try again in a moment.'
    }
  }

  if (providerToken !== startToken || request !== recipeQuestion) return
  const wallMs = Date.now()
  const id = `recipe-question-${request}`
  const status = locations ? 'executed' : 'failed'
  app.set({ recipeLocations: locations })
  app.pushVoice({ id, t: state.frame?.t ?? 0, wallMs, transcript: command.transcript, asrConfidence: command.asrConfidence ?? null, intent,
    action: reply, status, latencyMs: Math.round(performance.now() - started) })
  app.pushEvent({ id, t: state.frame?.t ?? 0, wallMs, kind: 'command', level: locations ? 'info' : 'warn', source: 'voice', message: reply })
  readAloud(reply)
}

export function startProvider(kind: ProviderKind) {
  provider?.stop()
  provider = null
  webcam?.stop()
  webcam = null
  history.clear()
  const token = ++startToken
  if (kind === 'webcam') {
    // camera permission and the model load first; the pipeline starts once frames can flow
    app.set({ providerKind: kind, providerStatus: 'connecting', providerDetail: 'starting webcam', frame: null, recipe: null, recipeLocations: null, faults: [], send: () => {} })
    let cam: WebcamPose | null = null
    // the pose model and its runtime load only when the webcam is used
    import('../vision/webcamPose')
      .then(({ WebcamPose }) => {
        if (token !== startToken) return
        cam = new WebcamPose()
        return cam.start((stage) => { if (token === startToken) app.set({ providerDetail: stage }) })
      })
      .then(() => {
        if (!cam) return
        if (token !== startToken) return cam.stop()
        webcam = cam
        runProvider(kind, new SimulationProvider(localRepo, cam))
        // a new camera needs the floor set up before positions mean anything
        if (!app.get().config.floorCalibrationMeasured) app.setModule('calibration')
      })
      .catch((e: unknown) => {
        if (token !== startToken) return
        app.set({ providerStatus: 'error', providerDetail: e instanceof Error ? e.message : 'Could not start the webcam.' })
      })
    return
  }
  const s = app.get()
  runProvider(kind, kind === 'simulation' ? new SimulationProvider(localRepo) : new HardwareProvider(s.liveUrl))
}

function runProvider(kind: ProviderKind, p: DataProvider) {
  const s = app.get()
  inventoryRepo = kind === 'hardware' ? new HttpInventoryRepository(httpBaseFromWs(s.liveUrl)) : localRepo
  provider = p
  lastTaskKey = null
  app.set({ providerKind: kind, frame: null, recipe: null, recipeLocations: null, faults: [], send: (cmd) => {
    if (cmd.type === 'voice.utterance') {
      const intent = parseUtterance(cmd.transcript)
      if (intent.name === 'recipe.ingredientLocations') {
        void answerRecipeQuestion(cmd, intent)
        return
      }
    }
    p.send(cmd)
  } })
  p.start(s.config, {
    frame(frame) {
      const cfg = app.get().config
      if (surfaceIndex.size !== cfg.cabinets.length) surfaceIndex = new Map(cfg.cabinets.map((c, i) => [c.id, i]))
      history.push(frame, surfaceIndex.get(frame.selection.activeId ?? '') ?? -1)
      app.set({ frame })
    },
    event: (e) => app.pushEvent(e),
    voice: (v) => app.pushVoice(v),
    recipe: (r) => app.set({ recipe: r, recipeLocations: null }),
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
