import { DEMO_RECIPE } from '../config/recipe'
import type { RecipePhase } from '../contracts/recipe'
import type { EventKind, EventLevel, SystemEvent } from '../contracts/events'
import type { Mat3 } from '../contracts/geometry'
import type { InventoryItem } from '../contracts/inventory'
import type { KitchenConfig } from '../contracts/kitchen'
import type { DataProvider, FaultId, ProviderCommand, ProviderKind, ProviderListeners } from '../contracts/provider'
import type { WebcamPose } from '../vision/webcamPose'
import type { HealthSample, LinkState, ProjectorState, SelectionState, TelemetryFrame, TestPattern } from '../contracts/telemetry'
import type { CommandStatus, ParsedIntent, VoiceCommand } from '../contracts/voice'
import type { InventoryRepository } from '../inventory/repository'
import { findItem } from '../inventory/status'
import { buildCameraModel, type CameraModel } from '../spatial/camera'
import { estimateHomography } from '../spatial/homography'
import { isMotorizedProjector, projectorCoverage, projectorTarget, solveProjection } from '../spatial/projector'
import { computeProximity } from '../spatial/proximity'
import { initialSelection, restrictFixedSelection, stepSelection } from '../spatial/selection'
import { projectableSurfaces, type SurfaceFace } from '../spatial/surfaces'
import { clamp, len2, len3, sub3, v2, v3, xy } from '../spatial/vec'
import { parseUtterance } from '../voice/parser'
import { synthesiseDetection } from './detector'
import { fbm, smoothNoise } from './noise'
import { SimPerson } from './person'
import { FloorTracker } from './tracker'

const TICK_MS = 1000 / 30
const FRAME_PERIOD_MS = 1000 / 30
const HIGHLIGHT_MS = 7000

let eventSeq = 0
const eid = () => `e${(++eventSeq).toString(36)}`

/**
 * Self-contained kitchen simulator. Every value it emits is caused by
 * something upstream: the body moves → the detector sees it through the
 * camera model → the tracker estimates floor position through the operator's
 * calibration → the selector picks a surface → the mount slews → the optics
 * change. Faults and voice commands enter at the same points real ones would.
 */
export class SimulationProvider implements DataProvider {
  readonly kind: ProviderKind
  readonly capabilities: DataProvider['capabilities']

  private cfg!: KitchenConfig
  private l!: ProviderListeners
  private timer: ReturnType<typeof setInterval> | null = null
  private lastReal = 0
  private t = 0
  private timeScale = 1
  private seq = 0

  private cam!: CameraModel
  private faces: SurfaceFace[] = []
  private H: Mat3 | null = null
  private person!: SimPerson
  private tracker = new FloorTracker()
  private selection: SelectionState = initialSelection()
  private highlightUntil = 0

  // vision timing
  private nextFrameAt = 0
  private frameTimes: number[] = []
  private dropped = 0
  private lastInferenceMs = 20
  private lastDetections: TelemetryFrame['detections'] = []

  // projector mount
  private pan = 0
  private tilt = 45
  private settledAt = 0
  private testPattern: TestPattern = 'none'

  // hue
  private hueOn = true
  private hueBrightness = 0.65

  private faults = new Set<FaultId>()
  private stepIndex = 0
  /** A recipe starts by collecting its ingredients. */
  private phase: RecipePhase = 'gather'
  private recipe = DEMO_RECIPE
  private repeatId = 0
  private lastCoordAt = -1e9
  private lastLinks: Record<string, LinkState> = {}
  private lastContentFits = true
  private repo: InventoryRepository
  private voiceQueue: Promise<void> = Promise.resolve()
  private taskSurfaceIds: string[] = []

  /** Real camera + pose model in this browser. When set, its detections replace the simulated body's. */
  private source: WebcamPose | null
  private lastPoseSeq = -1
  private lastPoseT = 0

  constructor(repo: InventoryRepository, source: WebcamPose | null = null) {
    this.repo = repo
    this.source = source
    this.kind = source ? 'webcam' : 'simulation'
    this.capabilities = source
      ? { simulation: false, faultInjection: false, utteranceInjection: true }
      : { simulation: true, faultInjection: true, utteranceInjection: true }
  }

  start(config: KitchenConfig, listeners: ProviderListeners) {
    this.l = listeners
    this.person = new SimPerson(v2(1.6, 1.6))
    this.applyConfig(config, true)
    const a = projectorTarget(config.projector, this.faces[0] ?? { center: v3(1, 0.3, 1.8) }, { panDeg: this.pan, tiltDeg: this.tilt })
    this.pan = a.panDeg
    this.tilt = a.tiltDeg
    this.lastReal = performance.now()
    if (this.source) {
      this.source.getSize = () => this.cfg.camera.resolution
      this.source.getHomography = () => this.H
    }
    this.l.status('running', this.source ? 'webcam' : 'simulation')
    this.emit('system', 'info', 'sim', 'Simulation provider started', { tickHz: 30, camera: config.camera.id, projector: config.projector.id })
    this.reportRecipe()
    this.timer = setInterval(() => this.tick(), TICK_MS)
  }

  stop() {
    this.source?.stop()
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.l?.status('idle')
  }

  send(cmd: ProviderCommand) {
    switch (cmd.type) {
      case 'config.update':
        this.applyConfig(cmd.config, false, cmd.preview)
        break
      case 'projection.rasterMappings':
        this.cfg = { ...this.cfg, rasterMappings: cmd.mappings }
        break
      case 'projection.testPattern':
        this.testPattern = cmd.pattern
        this.emit('calibration', 'info', 'projector', cmd.pattern === 'none' ? 'Test pattern cleared' : `Test pattern ${cmd.pattern}`, { pattern: cmd.pattern })
        break
      case 'projection.pin':
        this.pin(cmd.surfaceId, 'operator')
        break
      case 'recipe.setStep':
        this.setStep('cook', cmd.stepIndex, 'operator')
        break
      case 'recipe.load': {
        const same = cmd.recipe.id === this.recipe.id
        this.recipe = cmd.recipe
        this.setStep(same ? this.phase : 'gather', same ? this.stepIndex : 0, 'operator')
        break
      }
      case 'recipe.gather':
        this.setStep('gather', 0, 'operator')
        break
      case 'recipe.next':
        if (this.phase === 'gather') this.setStep('cook', 0, 'operator')
        else this.setStep('cook', this.stepIndex + 1, 'operator')
        break
      case 'recipe.previous':
        if (this.phase === 'cook' && this.stepIndex === 0) this.setStep('gather', 0, 'operator')
        else this.setStep(this.phase, this.stepIndex - 1, 'operator')
        break
      case 'recipe.repeat':
        this.setStep(this.phase, this.stepIndex, 'operator', true)
        break
      case 'selection.context':
        this.taskSurfaceIds = cmd.taskSurfaceIds
        break
      case 'voice.utterance': {
        // utterances are handled strictly in arrival order, like a single ASR stream
        const transcript = cmd.transcript
        this.voiceQueue = this.voiceQueue.then(() => this.handleUtterance(transcript, cmd.asrConfidence)).catch(() => {})
        break
      }
      case 'lights.set':
        this.setLights(cmd.on, cmd.brightness, 'operator')
        break
      case 'sim.setTarget':
        this.person.setScenario(null)
        this.person.target = cmd.target
        break
      case 'sim.teleport':
        this.person.setScenario(null)
        this.person.position = cmd.position
        this.person.velocity = v2(0, 0)
        this.person.target = null
        break
      case 'sim.setVelocity':
        this.person.manual = cmd.velocity
        if (len2(cmd.velocity) > 0) this.person.setScenario(null)
        break
      case 'sim.turn':
        if (cmd.rate !== undefined) this.person.turnRate = cmd.rate
        if (cmd.delta !== undefined) this.person.turnBy(cmd.delta)
        break
      case 'sim.scenario':
        this.person.setScenario(cmd.scenario)
        this.emit('system', 'info', 'sim', cmd.scenario ? `Scenario ${cmd.scenario} started` : 'Scenario stopped')
        break
      case 'sim.fault':
        if (cmd.active) this.faults.add(cmd.fault)
        else this.faults.delete(cmd.fault)
        this.emit(cmd.active ? 'error' : 'system', cmd.active ? 'warn' : 'info', 'sim.fault', `${cmd.active ? 'Injected' : 'Cleared'} fault: ${cmd.fault}`)
        break
      case 'sim.timeScale':
        this.timeScale = cmd.scale
        break
    }
  }

  // ───────────────────────────────────────────── configuration

  private applyConfig(cfg: KitchenConfig, initial: boolean, preview = false) {
    this.cfg = cfg
    this.cam = buildCameraModel(cfg.camera)
    this.person.height = cfg.occupant.heightM
    this.person.radius = cfg.occupant.shoulderWidthM / 2
    this.faces = projectableSurfaces(cfg)
    const pts = cfg.floorCalibration
    this.H = estimateHomography(
      pts.map((p) => ({ x: p.image.u, y: p.image.v })),
      pts.map((p) => p.floor),
    )
    if (!initial) {
      if (!preview) this.emit('calibration', 'info', 'config', 'Kitchen configuration applied', { version: cfg.version, surfaces: this.faces.length, markers: pts.length })
      if (this.selection.activeId && !this.faces.some((f) => f.id === this.selection.activeId)) this.selection = initialSelection()
    }
    if (!this.H) this.emit('error', 'error', 'cv.calibration', 'Floor homography is degenerate; tracking disabled', { markers: pts.length })
  }

  // ───────────────────────────────────────────── main loop

  private tick() {
    const now = performance.now()
    const realDt = Math.min(100, now - this.lastReal)
    this.lastReal = now
    const dt = realDt * (this.source ? 1 : this.timeScale)
    if (dt <= 0) return
    this.t += dt
    const cfg = this.cfg

    this.person.step(dt, cfg)

    // vision frames complete at the capture cadence, slower if inference overruns
    const cameraUp = !this.faults.has('camera')
    let visionFrame = false
    const camXY = xy(cfg.camera.position)
    if (this.source) {
      // a real camera: take each new pose result once; coast if the camera stalls
      const sample = this.source.take()
      if (sample && sample.seq !== this.lastPoseSeq) {
        this.lastPoseSeq = sample.seq
        visionFrame = true
        this.lastDetections = sample.det ? [sample.det] : []
        this.lastInferenceMs = sample.inferenceMs
        for (const ev of this.tracker.step(sample.det, this.H, camXY, cfg.tracking, Math.max(1, this.t - this.lastPoseT))) this.onTrackEvent(ev.type, ev.id)
        this.lastPoseT = this.t
      } else if (this.t - this.lastPoseT > 250 && this.t >= this.nextFrameAt) {
        this.lastDetections = []
        for (const ev of this.tracker.step(null, this.H, camXY, cfg.tracking, FRAME_PERIOD_MS)) this.onTrackEvent(ev.type, ev.id)
        this.nextFrameAt = this.t + FRAME_PERIOD_MS
      }
    } else if (cameraUp && this.t >= this.nextFrameAt) {
      visionFrame = true
      const s = this.t / 1000
      const overload = this.faults.has('inference-overload') ? 38 + fbm(41, s) * 8 : 0
      const truthPos = this.truthPosition()
      const det = synthesiseDetection(this.cam, truthPos, len2(this.person.velocity), this.person, this.t, this.person.heading)
      this.lastDetections = det ? [det] : []
      this.lastInferenceMs = 17.5 + this.lastDetections.length * 2.6 + fbm(42, s * 0.8) * 1.6 + overload
      const framesTaken = Math.max(1, Math.ceil(this.lastInferenceMs / FRAME_PERIOD_MS))
      this.dropped += framesTaken - 1
      this.nextFrameAt = Math.max(this.nextFrameAt + framesTaken * FRAME_PERIOD_MS, this.t)
      this.frameTimes.push(this.t)
      for (const ev of this.tracker.step(det, this.H, camXY, cfg.tracking, framesTaken * FRAME_PERIOD_MS)) this.onTrackEvent(ev.type, ev.id)
    } else if (!cameraUp && this.t >= this.nextFrameAt) {
      // no frames arrive; the tracker coasts on its own clock
      this.lastDetections = []
      for (const ev of this.tracker.step(null, this.H, xy(cfg.camera.position), cfg.tracking, FRAME_PERIOD_MS)) this.onTrackEvent(ev.type, ev.id)
      this.nextFrameAt = this.t + FRAME_PERIOD_MS
    }
    while (this.frameTimes.length && this.frameTimes[0] < this.t - 1000) this.frameTimes.shift()

    const track = this.tracker.state
    const proximity = computeProximity(cfg, this.faces, track.position, track.heading, track.headingConfidence, { taskSurfaceIds: this.taskSurfaceIds })
    if (this.highlightUntil && this.t > this.highlightUntil) {
      this.highlightUntil = 0
      this.selection = { ...this.selection, highlightId: null }
    }
    const availableSelection = restrictFixedSelection(this.selection, cfg, this.faces)
    const { state, transition } = stepSelection(availableSelection, proximity, cfg.selection, dt)
    this.selection = state
    if (transition) {
      this.emit('transition', 'info', 'selector', `Projection ${transition.from ?? '∅'} → ${transition.to}`, {
        from: transition.from,
        to: transition.to,
        reason: transition.reason,
        marginM: Number.isFinite(transition.marginM) ? +transition.marginM.toFixed(3) : null,
        dwellMs: Math.round(transition.dwellMs),
      })
    }

    const health = this.health(visionFrame)
    if (this.source) {
      const fps = this.source.fps()
      health.camera = { ...health.camera, fps, inferenceMs: this.lastInferenceMs, state: fps === 0 ? 'offline' : fps < 12 ? 'degraded' : 'online', droppedFrames: 0 }
    }
    const projector = this.stepProjector(dt, health)

    if (track.position && this.t - this.lastCoordAt >= 1000) {
      this.lastCoordAt = this.t
      this.emit('coord', 'debug', 'cv.tracker', `fix x=${track.position.x.toFixed(3)} y=${track.position.y.toFixed(3)}`, {
        id: track.id,
        x: +track.position.x.toFixed(3),
        y: +track.position.y.toFixed(3),
        v: +(track.velocity ? len2(track.velocity) : 0).toFixed(2),
        conf: +track.confidence.toFixed(2),
        surface: this.selection.activeId,
      })
    }
    this.checkLinks(health)

    const truthPos = this.truthPosition()
    const frame: TelemetryFrame = {
      seq: ++this.seq,
      t: this.t,
      wallMs: Date.now(),
      detections: this.lastDetections,
      track,
      proximity,
      selection: this.selection,
      projector,
      health,
      truth: this.source ? undefined : {
        position: v3(truthPos.x, truthPos.y, 0),
        velocity: this.person.velocity,
        heading: this.person.heading,
        target: this.person.target,
        scenario: this.person.scenario ? `${this.person.scenario.label} · ${this.person.scenarioNote}` : null,
      },
    }
    this.l.frame(frame)
  }

  private truthPosition() {
    const s = this.person.sway(this.t)
    return v2(this.person.position.x + s.x, this.person.position.y + s.y)
  }

  private onTrackEvent(type: string, id: number) {
    const map: Record<string, [EventLevel, string]> = {
      acquired: ['info', `Track #${id} acquired`],
      confirmed: ['info', `Track #${id} confirmed`],
      coasting: ['warn', `Track #${id} coasting (no detection)`],
      lost: ['warn', `Track #${id} lost`],
    }
    const [level, msg] = map[type]
    this.emit('tracking', level, 'cv.tracker', msg, { id })
  }

  // ───────────────────────────────────────────── projector

  private stepProjector(dt: number, health: HealthSample): ProjectorState {
    const cfg = this.cfg
    const connected = !this.faults.has('projector')
    const motorized = isMotorizedProjector(cfg.projector)
    const face = this.faces.find((f) => f.id === this.selection.activeId) ?? null
    const target = projectorTarget(cfg.projector, face, { panDeg: this.pan, tiltDeg: this.tilt })
    if (!motorized) {
      this.pan = target.panDeg
      this.tilt = target.tiltDeg
      this.settledAt = -Infinity
    } else if (connected) {
      const maxStep = (cfg.projector.slewRateDegPerSec * dt) / 1000
      const dp = target.panDeg - this.pan
      const dtl = target.tiltDeg - this.tilt
      const d = Math.hypot(dp, dtl)
      if (d > maxStep) {
        this.pan += (dp / d) * maxStep
        this.tilt += (dtl / d) * maxStep
        this.settledAt = this.t
      } else {
        this.pan = target.panDeg
        this.tilt = target.tiltDeg
      }
    }
    const slewing = motorized && Math.hypot(target.panDeg - this.pan, target.tiltDeg - this.tilt) > 0.05
    const shutterOpen = connected && !!face && (!motorized || (!slewing && this.t - this.settledAt > 140))
    const mapping = face && !motorized ? projectorCoverage(cfg, this.faces).get(face.id)?.mapping : undefined
    const sol = face ? solveProjection(cfg.projector, this.pan, this.tilt, face, health.hue.ambientLux, mapping?.corners) : null
    if (sol && face && !slewing && sol.contentFits !== this.lastContentFits) {
      this.lastContentFits = sol.contentFits
      if (!sol.contentFits) this.emit('error', 'warn', 'projector', `Content on ${face.id} exceeds raster; clipped`, { surface: face.id })
    }
    return {
      connected,
      panDeg: this.pan,
      tiltDeg: this.tilt,
      targetPanDeg: target.panDeg,
      targetTiltDeg: target.tiltDeg,
      slewing,
      shutterOpen,
      surfaceId: face?.id ?? null,
      throwM: sol?.throwM ?? 0,
      footprint: sol?.footprint ?? null,
      contentQuad: sol?.contentQuad ?? null,
      prewarpPixels: sol?.prewarpPixels ?? null,
      prewarp: sol?.prewarp ?? null,
      contentFits: sol?.contentFits ?? false,
      pxPerCm: sol?.pxPerCm ?? 0,
      projectedLux: sol?.projectedLux ?? 0,
      contrastRatio: sol?.contrastRatio ?? 0,
      testPattern: this.testPattern,
    }
  }

  // ───────────────────────────────────────────── health

  private health(visionFrame: boolean): HealthSample {
    const s = this.t / 1000
    const cameraUp = !this.faults.has('camera')
    const fps = cameraUp ? this.frameTimes.length : 0
    const inferenceMs = cameraUp ? this.lastInferenceMs : 0
    const exposureMs = clamp(8 + (1 - this.ambientDaylight() / 250) * 6, 2, 33)
    void visionFrame
    const hueUp = !this.faults.has('hue')
    const ambientLux = this.ambientLux()
    return {
      camera: {
        state: !cameraUp ? 'offline' : fps < 20 || inferenceMs > 40 ? 'degraded' : 'online',
        fps,
        inferenceMs,
        pipelineMs: cameraUp ? exposureMs / 2 + inferenceMs + 2.2 + fbm(43, s) * 0.6 + 3.1 : 0,
        droppedFrames: this.dropped,
        exposureMs,
      },
      projector: {
        state: this.faults.has('projector') ? 'offline' : 'online',
        panelTempC: 38 + 6 * (1 - Math.exp(-s / 240)) + smoothNoise(44, s * 0.05) * 0.4,
        uptimeS: s,
      },
      hue: {
        state: hueUp ? 'online' : 'offline',
        bridgeRttMs: hueUp ? 34 + fbm(45, s * 0.3) * 9 : 0,
        brightness: this.hueBrightness,
        on: this.hueOn,
        ambientLux,
      },
    }
  }

  private ambientDaylight() {
    const d = this.cfg.environment.daylightLux
    return Math.max(0, d * (1 + smoothNoise(46, this.t / 60000) * 0.27))
  }

  /** Lux at the counter: daylight + ceiling Hue group at its configured full output. */
  private ambientLux() {
    return this.ambientDaylight() + (this.hueOn ? this.hueBrightness * this.cfg.environment.roomLightLux : 0)
  }

  private checkLinks(h: HealthSample) {
    const links: Record<string, LinkState> = { camera: h.camera.state, projector: h.projector.state, hue: h.hue.state }
    for (const [k, state] of Object.entries(links)) {
      const prev = this.lastLinks[k]
      if (prev && prev !== state) {
        const level: EventLevel = state === 'offline' ? 'error' : state === 'degraded' ? 'warn' : 'info'
        this.emit(state === 'online' ? 'system' : 'error', level, k, `${k} link ${prev} → ${state}`, { link: k, from: prev, to: state })
      }
      this.lastLinks[k] = state
    }
  }

  // ───────────────────────────────────────────── commands

  private pin(surfaceId: string | null, by: string) {
    if (surfaceId && !isMotorizedProjector(this.cfg.projector) && projectorCoverage(this.cfg, this.faces).get(surfaceId)?.status !== 'reachable') {
      this.emit('command', 'warn', 'selector', `${surfaceId} is outside fixed projector coverage`, { by, surface: surfaceId })
      return false
    }
    this.selection = { ...this.selection, pinnedId: surfaceId }
    this.emit('transition', 'info', 'selector', surfaceId ? `Projection pinned to ${surfaceId}` : 'Projection released to follow operator', { by, surface: surfaceId })
    return true
  }

  private setStep(phase: RecipePhase, i: number, by: string, repeat = false) {
    const n = this.recipe.steps.length
    this.phase = phase
    this.stepIndex = phase === 'gather' ? 0 : clamp(i, 0, n - 1)
    this.reportRecipe(repeat)
    if (phase === 'gather') {
      this.emit('command', 'info', 'recipe', repeat ? 'Repeated ingredient list' : 'Gather ingredients', { by, step: 0 })
      return
    }
    const label = repeat ? 'Repeated step' : 'Recipe step'
    this.emit('command', 'info', 'recipe', `${label} ${this.stepIndex + 1}/${n}`, { by, step: this.stepIndex + 1 })
  }

  private reportRecipe(repeat = false) {
    this.l.recipe({
      recipeId: this.recipe.id, phase: this.phase, stepIndex: this.stepIndex, definition: this.recipe,
      ...(repeat ? { repeatId: ++this.repeatId } : {}),
    })
  }

  private setLights(on: boolean, brightness: number, by: string): boolean {
    if (this.faults.has('hue')) {
      this.emit('error', 'error', 'hue', 'Hue bridge unreachable; light command dropped', { by })
      return false
    }
    this.hueOn = on
    this.hueBrightness = clamp(brightness, 0.01, 1)
    this.emit('command', 'info', 'hue', `Lights ${on ? `on @ ${Math.round(this.hueBrightness * 100)}%` : 'off'}`, { by, on, brightness: +this.hueBrightness.toFixed(2), ambientLux: Math.round(this.ambientLux()) })
    return true
  }

  private async handleUtterance(transcript: string, recognizedConfidence?: number) {
    const t0 = this.t
    const truth = this.truthPosition()
    // far-field mic array is co-located with the projector on the ceiling
    const micDist = len3(sub3(v3(truth.x, truth.y, 1.6), this.cfg.projector.position))
    const nearRange = this.faces.length ? Math.max(0, 1 - Math.hypot(truth.x - 2.48, truth.y - 0.6) / 1.2) : 0
    const asrConfidence = recognizedConfidence ?? clamp(0.975 - 0.035 * micDist - 0.12 * nearRange + fbm(47, this.t / 700) * 0.02, 0.3, 0.995)
    const intent = parseUtterance(transcript)
    let status: CommandStatus = 'executed'
    let action = ''
    let detail: string | undefined

    if (asrConfidence < 0.6) {
      status = 'rejected'
      action = 'none'
      detail = `ASR confidence ${asrConfidence.toFixed(2)} below 0.60`
    } else if (intent.name === 'unknown') {
      status = 'rejected'
      action = 'none'
      detail = 'No grammar match'
    } else {
      try {
        const r = await this.execute(intent)
        action = r.action
        if (!r.ok) {
          status = 'failed'
          detail = r.detail
        }
      } catch (e) {
        status = 'failed'
        action = 'error'
        detail = e instanceof Error ? e.message : String(e)
      }
    }
    const latencyMs = 180 + transcript.length * 6 + 14 + (intent.name.startsWith('inventory') ? 22 : 4) + (intent.name === 'lights.set' ? 41 : 0)
    const cmd: VoiceCommand = { id: eid(), t: t0, wallMs: Date.now(), transcript, asrConfidence, intent, action, status, detail, latencyMs }
    this.l.voice(cmd)
    this.emit('command', status === 'executed' ? 'info' : status === 'rejected' ? 'warn' : 'error', 'voice', `"${transcript}" → ${intent.name} [${status}]`, {
      intent: intent.name,
      asr: +asrConfidence.toFixed(2),
      action,
      ...(detail ? { detail } : {}),
    })
  }

  private async execute(intent: ParsedIntent): Promise<{ ok: boolean; action: string; detail?: string }> {
    const n = this.recipe.steps.length
    switch (intent.name) {
      case 'recipe.next':
        if (this.phase === 'gather') {
          this.setStep('cook', 0, 'voice')
          return { ok: true, action: `step → 1/${n}` }
        }
        if (this.stepIndex >= n - 1) return { ok: false, action: 'none', detail: 'Already at final step' }
        this.setStep('cook', this.stepIndex + 1, 'voice')
        return { ok: true, action: `step → ${this.stepIndex + 1}/${n}` }
      case 'recipe.previous':
        if (this.phase === 'gather') return { ok: false, action: 'none', detail: 'Already at the ingredient list' }
        if (this.stepIndex === 0) {
          this.setStep('gather', 0, 'voice')
          return { ok: true, action: 'gather ingredients' }
        }
        this.setStep('cook', this.stepIndex - 1, 'voice')
        return { ok: true, action: `step → ${this.stepIndex + 1}/${n}` }
      case 'recipe.repeat':
        this.setStep(this.phase, this.stepIndex, 'voice', true)
        return { ok: true, action: this.phase === 'gather' ? 're-project ingredient list' : `re-project step ${this.stepIndex + 1}` }
      case 'recipe.gather':
        this.setStep('gather', 0, 'voice')
        return { ok: true, action: 'gather ingredients' }
      case 'recipe.goto': {
        const req = Number(intent.slots.step)
        const idx = req === -1 ? n - 1 : req - 1
        if (idx < 0 || idx >= n) return { ok: false, action: 'none', detail: `Step ${req} out of range 1–${n}` }
        this.setStep('cook', idx, 'voice')
        return { ok: true, action: `step → ${idx + 1}/${n}` }
      }
      case 'inventory.locate': {
        const items = await this.repo.list()
        const it = findItem(items, String(intent.slots.item))
        if (!it) return { ok: false, action: 'none', detail: `No inventory match for "${intent.slots.item}"` }
        this.selection = { ...this.selection, highlightId: it.cabinetId }
        this.highlightUntil = this.t + HIGHLIGHT_MS
        return { ok: true, action: `highlight ${it.cabinetId} shelf ${it.shelf + 1} (${it.name})` }
      }
      case 'inventory.add': {
        const items = await this.repo.list()
        const it = findItem(items, String(intent.slots.item))
        const qty = Number(intent.slots.qty ?? 1)
        if (it) {
          const updated: InventoryItem = { ...it, quantity: +(it.quantity + qty).toFixed(3) }
          await this.repo.upsert(updated)
          this.l.inventoryChanged()
          return { ok: true, action: `${it.name}: ${it.quantity} → ${updated.quantity} ${it.unit}` }
        }
        const location = String(intent.slots.location ?? 'P1')
        const name = String(intent.slots.item).replace(/\b\w/g, (c) => c.toUpperCase())
        const unit = (intent.slots.unit as InventoryItem['unit']) ?? 'pcs'
        await this.repo.upsert({ id: eid(), name, quantity: qty, unit, reorderAt: 0, cabinetId: location, shelf: 0, openedOn: null, expiresOn: null, updatedAt: new Date().toISOString() })
        this.l.inventoryChanged()
        return { ok: true, action: `created ${name} × ${qty} ${unit} in ${location}` }
      }
      case 'inventory.use': {
        const items = await this.repo.list()
        const it = findItem(items, String(intent.slots.item))
        if (!it) return { ok: false, action: 'none', detail: `No inventory match for "${intent.slots.item}"` }
        const use = intent.slots.all ? it.quantity : convert(Number(intent.slots.qty ?? 1), intent.slots.unit as string | undefined, it.unit)
        if (use === null) return { ok: false, action: 'none', detail: `Cannot convert ${intent.slots.unit} to ${it.unit}` }
        const next = Math.max(0, +(it.quantity - use).toFixed(3))
        await this.repo.upsert({ ...it, quantity: next, openedOn: it.openedOn ?? new Date().toISOString().slice(0, 10) })
        this.l.inventoryChanged()
        return { ok: true, action: `${it.name}: ${it.quantity} → ${next} ${it.unit}` }
      }
      case 'projection.pin': {
        const raw = String(intent.slots.surface)
        const id = raw === 'HERE' ? this.selection.activeId : this.faces.find((f) => f.id.toUpperCase() === raw)?.id ?? null
        if (!id) return { ok: false, action: 'none', detail: raw === 'HERE' ? 'No active surface' : `Unknown or non-projectable surface ${raw}` }
        if (!this.pin(id, 'voice')) return { ok: false, action: 'none', detail: `${id} is outside fixed projector coverage` }
        return { ok: true, action: `pin → ${id}` }
      }
      case 'projection.release':
        this.pin(null, 'voice')
        return { ok: true, action: 'follow operator' }
      case 'lights.set': {
        const on = Number(intent.slots.on) === 1
        const b = intent.slots.brightness !== undefined ? Number(intent.slots.brightness) : this.hueBrightness
        const ok = this.setLights(on, b, 'voice')
        return ok ? { ok, action: on ? `hue group on @ ${Math.round(b * 100)}%` : 'hue group off' } : { ok, action: 'none', detail: 'Hue bridge unreachable' }
      }
      default:
        return { ok: false, action: 'none', detail: 'Unhandled intent' }
    }
  }

  private emit(kind: EventKind, level: EventLevel, source: string, message: string, data?: SystemEvent['data']) {
    this.l.event({ id: eid(), t: this.t, wallMs: Date.now(), kind, level, source, message, data })
  }
}

const UNIT_FACTORS: Record<string, [string, number]> = { g: ['mass', 1], kg: ['mass', 1000], ml: ['vol', 1], l: ['vol', 1000], tsp: ['vol', 5], tbsp: ['vol', 15], cup: ['vol', 240], pcs: ['count', 1] }

/** Converts a spoken amount into the item's stock unit; null if dimensions differ. */
export function convert(qty: number, from: string | undefined, to: string): number | null {
  if (!from) return qty
  const a = UNIT_FACTORS[from]
  const b = UNIT_FACTORS[to]
  if (!a || !b || a[0] !== b[0]) return null
  return (qty * a[1]) / b[1]
}
