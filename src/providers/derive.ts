import type { KitchenConfig, RasterMapping } from '../contracts/kitchen'
import type { ProjectorState, SelectionState, TelemetryFrame } from '../contracts/telemetry'
import { isMotorizedProjector, projectorCoverage, projectorTarget, solveProjection } from '../spatial/projector'
import { computeProximity } from '../spatial/proximity'
import { initialSelection, restrictFixedSelection, stepSelection } from '../spatial/selection'
import { projectableSurfaces, type SurfaceFace } from '../spatial/surfaces'

type PartialFrame = Partial<TelemetryFrame> & Pick<TelemetryFrame, 'seq' | 't' | 'detections' | 'track' | 'health'>

/**
 * Fills the derived sections of a frame (proximity, selection, projector
 * geometry) with the shared spatial library, for backends that only stream
 * vision + health. A fixed projector uses the local stationary pose and selector.
 */
export class FrameDeriver {
  private faces: SurfaceFace[] = []
  private cfg!: KitchenConfig
  private selection: SelectionState = initialSelection()
  private lastT: number | null = null
  private taskSurfaceIds: string[] = []

  setTaskSurfaces(ids: string[]) {
    this.taskSurfaceIds = ids
  }

  setConfig(cfg: KitchenConfig) {
    this.cfg = cfg
    this.faces = projectableSurfaces(cfg)
  }

  setBackendConfig(cfg: KitchenConfig) {
    const { mountMode, fixedAim } = this.cfg.projector
    this.setConfig({ ...cfg, projector: { ...cfg.projector, mountMode, fixedAim }, rasterMappings: this.cfg.rasterMappings })
  }

  setRasterMappings(rasterMappings: RasterMapping[]) {
    this.cfg = { ...this.cfg, rasterMappings }
  }

  /** Fixed pins control content placement entirely in the browser. */
  pinFixedSurface(id: string | null): boolean {
    if (isMotorizedProjector(this.cfg.projector)) return false
    if (id === null || projectorCoverage(this.cfg, this.faces).get(id)?.status === 'reachable') {
      this.selection = { ...this.selection, pinnedId: id }
    }
    return true
  }

  complete(f: PartialFrame): TelemetryFrame {
    const dt = this.lastT === null ? 33 : Math.max(0, f.t - this.lastT)
    this.lastT = f.t
    // older backends omit facing; treat as unknown rather than undefined
    const track = { ...f.track, heading: f.track.heading ?? null, headingSource: f.track.headingSource ?? null, headingConfidence: f.track.headingConfidence ?? 0 }
    const motorized = isMotorizedProjector(this.cfg.projector)
    const proximity = (motorized ? f.proximity : undefined) ?? computeProximity(this.cfg, this.faces, track.position, track.heading, track.headingConfidence, { taskSurfaceIds: this.taskSurfaceIds })
    if (motorized && f.selection) this.selection = f.selection
    else {
      const availableSelection = restrictFixedSelection(this.selection, this.cfg, this.faces)
      this.selection = stepSelection(availableSelection, proximity, this.cfg.selection, dt).state
    }
    const projector = this.completeProjector(f.projector, f.health.hue.ambientLux)
    return { ...f, track, wallMs: f.wallMs ?? Date.now(), proximity, selection: this.selection, projector }
  }

  private completeProjector(reported: Partial<ProjectorState> | undefined, ambientLux: number): ProjectorState {
    const motorized = isMotorizedProjector(this.cfg.projector)
    const p = motorized ? reported : undefined
    const id = p?.surfaceId ?? this.selection.activeId
    const face = this.faces.find((x) => x.id === id) ?? null
    const target = projectorTarget(this.cfg.projector, face)
    const pan = p?.panDeg ?? target.panDeg
    const tilt = p?.tiltDeg ?? target.tiltDeg
    const mapping = face && !motorized ? projectorCoverage(this.cfg, this.faces).get(face.id)?.mapping : undefined
    const sol = face ? solveProjection(this.cfg.projector, pan, tilt, face, ambientLux, mapping?.corners) : null
    return {
      connected: reported?.connected ?? false,
      panDeg: pan,
      tiltDeg: tilt,
      targetPanDeg: p?.targetPanDeg ?? target.panDeg,
      targetTiltDeg: p?.targetTiltDeg ?? target.tiltDeg,
      slewing: p?.slewing ?? false,
      shutterOpen: p?.shutterOpen ?? !!face,
      surfaceId: face?.id ?? null,
      throwM: p?.throwM ?? sol?.throwM ?? 0,
      footprint: p?.footprint ?? sol?.footprint ?? null,
      contentQuad: p?.contentQuad ?? sol?.contentQuad ?? null,
      prewarpPixels: p?.prewarpPixels ?? sol?.prewarpPixels ?? null,
      prewarp: p?.prewarp ?? sol?.prewarp ?? null,
      contentFits: p?.contentFits ?? sol?.contentFits ?? false,
      pxPerCm: p?.pxPerCm ?? sol?.pxPerCm ?? 0,
      projectedLux: p?.projectedLux ?? sol?.projectedLux ?? 0,
      contrastRatio: p?.contrastRatio ?? sol?.contrastRatio ?? 0,
      testPattern: reported?.testPattern ?? 'none',
    }
  }
}
