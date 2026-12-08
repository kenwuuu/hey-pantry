import type { KitchenConfig } from '../contracts/kitchen'
import type { ProjectorState, SelectionState, TelemetryFrame } from '../contracts/telemetry'
import { aimImageCenter, solveProjection } from '../spatial/projector'
import { computeProximity } from '../spatial/proximity'
import { initialSelection, stepSelection } from '../spatial/selection'
import { projectableSurfaces, type SurfaceFace } from '../spatial/surfaces'

type PartialFrame = Partial<TelemetryFrame> & Pick<TelemetryFrame, 'seq' | 't' | 'detections' | 'track' | 'health'>

/**
 * Fills the derived sections of a frame (proximity, selection, projector
 * geometry) with the shared spatial library, for backends that only stream
 * vision + health. Anything the backend does send is kept as-is.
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

  complete(f: PartialFrame): TelemetryFrame {
    const dt = this.lastT === null ? 33 : Math.max(0, f.t - this.lastT)
    this.lastT = f.t
    // older backends omit facing; treat as unknown rather than undefined
    const track = { ...f.track, heading: f.track.heading ?? null, headingSource: f.track.headingSource ?? null, headingConfidence: f.track.headingConfidence ?? 0 }
    const proximity = f.proximity ?? computeProximity(this.cfg, this.faces, track.position, track.heading, track.headingConfidence, { taskSurfaceIds: this.taskSurfaceIds })
    if (f.selection) this.selection = f.selection
    else this.selection = stepSelection(this.selection, proximity, this.cfg.selection, dt).state
    const projector = this.completeProjector(f.projector, f.health.hue.ambientLux)
    return { ...f, track, wallMs: f.wallMs ?? Date.now(), proximity, selection: this.selection, projector }
  }

  private completeProjector(p: Partial<ProjectorState> | undefined, ambientLux: number): ProjectorState {
    const id = p?.surfaceId ?? this.selection.activeId
    const face = this.faces.find((x) => x.id === id) ?? null
    const target = face ? aimImageCenter(this.cfg.projector, face.center) : { panDeg: 0, tiltDeg: 45 }
    const pan = p?.panDeg ?? target.panDeg
    const tilt = p?.tiltDeg ?? target.tiltDeg
    const sol = face ? solveProjection(this.cfg.projector, pan, tilt, face, ambientLux) : null
    return {
      connected: p?.connected ?? false,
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
      testPattern: p?.testPattern ?? 'none',
    }
  }
}
