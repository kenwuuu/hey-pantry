import { playAnimation, stopAnimation, type AnimationCue } from '../animation/playback'
import { targetSurfaces } from '../animation/surfaces'
import { isGathering, recipeDefinition } from '../config/recipe'
import type { DataProvider, ProviderCommand, ProviderKind } from '../contracts/provider'
import type { ParsedIntent, VoiceCommand } from '../contracts/voice'
import { findItem } from '../inventory/status'
import { taskSurfaceIds } from '../inventory/taskSurfaces'
import { HttpInventoryRepository, LocalInventoryRepository, type InventoryRepository } from '../inventory/repository'
import { HardwareProvider } from '../providers/HardwareProvider'
import { SimulationProvider } from '../sim/SimulationProvider'
import type { WebcamPose } from '../vision/webcamPose'
import { animationCommand } from '../voice/animationCues'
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
let animationRequest = 0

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
  const ids = [...new Set(locations?.ingredients.flatMap((ingredient) => ingredient.locations.map(({ cabinetId }) => cabinetId)))]
  const cue: AnimationCue = { id: 'cabinet-trace', target: { kind: 'surfaces', ids } }
  publishVoice({ id, t: state.frame?.t ?? 0, wallMs, transcript: command.transcript, asrConfidence: command.asrConfidence ?? null, intent,
    action: reply, status, latencyMs: Math.round(performance.now() - started) }, cue)
  app.pushEvent({ id, t: state.frame?.t ?? 0, wallMs, kind: 'command', level: locations ? 'info' : 'warn', source: 'voice', message: reply })
  readAloud(reply)
}

function publishVoice(command: VoiceCommand, cue?: AnimationCue) {
  app.pushVoice(command)
  if (command.status === 'executed' && cue && targetSurfaces(app.get().config, cue.target).length) playAnimation(cue)
}

function answerAnimationCommand(command: Extract<ProviderCommand, { type: 'voice.utterance' }>, intent: ParsedIntent) {
  const started = performance.now()
  const state = app.get()
  const id = `animation-${++animationRequest}`
  const result = animationCommand(intent, state.config)
  const asrConfidence = command.asrConfidence ?? null
  const rejected = asrConfidence !== null && asrConfidence < 0.6
  const status = rejected ? 'rejected' : 'cue' in result ? 'executed' : 'failed'
  const detail = rejected ? 'ASR confidence below 0.60' : 'detail' in result ? result.detail : undefined
  const action = 'cue' in result && !rejected ? result.action : detail ?? ''
  const t = state.frame?.t ?? 0
  const wallMs = Date.now()
  publishVoice({ id, t, wallMs, transcript: command.transcript, asrConfidence, intent, action, status, detail,
    latencyMs: Math.round(performance.now() - started) }, 'cue' in result ? result.cue : undefined)
  app.pushEvent({ id, t, wallMs, kind: 'command', level: status === 'executed' ? 'info' : 'warn', source: 'voice', message: action })
}

export function startProvider(kind: ProviderKind) {
  provider?.stop()
  provider = null
  webcam?.stop()
  webcam = null
  history.clear()
  stopAnimation()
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
      if (intent.name === 'animation.trace' || intent.name === 'animation.wave' || intent.name === 'animation.ripple') {
        answerAnimationCommand(cmd, intent)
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
    voice(command) {
      if (provider !== p) return
      const item = command.status === 'executed' && command.intent.name === 'inventory.locate'
        ? findItem(app.get().inventory, String(command.intent.slots.item))
        : null
      const cue: AnimationCue | undefined = item ? { id: 'cabinet-trace', target: { kind: 'surfaces', ids: [item.cabinetId] } } : undefined
      publishVoice(command, cue)
    },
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
