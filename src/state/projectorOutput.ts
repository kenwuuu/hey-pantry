import { create } from 'zustand'
import type { Pixel, Quad } from '../contracts/geometry'
import { WALL_SURFACE_ID, type KitchenConfig, type ProjectorSpec, type RasterMapping } from '../contracts/kitchen'
import { isRasterQuad, sameRasterResolution } from '../spatial/rasterMapping'
import { canProject, canShowRecipe, surfaceFace } from '../spatial/surfaces'
import { wallWindowSize } from '../spatial/wallSurface'
import { app } from './store'

export type OutputMode = 'calibrate' | 'project' | 'blackout'

interface OutputState {
  mode: OutputMode | null
  cabinetId: string | null
  follow: boolean
  draft: RasterMapping | null
  popup: Window | null
}

const OUTPUT_KEY = 'heypantry.projectorOutput.v1'
function savedOutput(): Pick<OutputState, 'mode' | 'cabinetId' | 'follow'> {
  try {
    const saved = JSON.parse(localStorage.getItem(OUTPUT_KEY) ?? '{}')
    return {
      mode: saved?.mode === 'project' || saved?.mode === 'blackout' ? saved.mode : null,
      cabinetId: typeof saved?.cabinetId === 'string' ? saved.cabinetId : null,
      follow: saved?.follow === true,
    }
  } catch {
    return { mode: null, cabinetId: null, follow: false }
  }
}

export const useProjectorOutput = create<OutputState>()(() => ({
  ...savedOutput(), draft: null, popup: null,
}))

useProjectorOutput.subscribe(({ cabinetId, follow, mode }, previous) => {
  if (cabinetId === previous.cabinetId && follow === previous.follow && mode === previous.mode) return
  try {
    localStorage.setItem(OUTPUT_KEY, JSON.stringify({ cabinetId, follow, mode }))
  } catch {
    // The current window can still be controlled without browser storage.
  }
})

export function outputCabinet(cfg: KitchenConfig, id: string | null) {
  return cfg.cabinets.find((c) => c.id === id && canProject(c)) ?? cfg.cabinets.find(canProject)
}

/** A surface that can be mapped: a projectable cabinet or the wall band. `aspect` is its content width ÷ height. */
export interface OutputSurface {
  id: string
  label: string
  aspect: number
}

export function mappableSurfaces(cfg: KitchenConfig): OutputSurface[] {
  const doors = cfg.cabinets.filter(canProject).map((c) => {
    const f = surfaceFace(c, cfg)
    return { id: c.id, label: c.label, aspect: f.contentWidth / f.contentHeight }
  })
  const w = cfg.wallSurface
  return w ? [...doors, { id: WALL_SURFACE_ID, label: 'Back wall band', aspect: w.width / wallWindowSize(w).heightM }] : doors
}

/** The surface picked for mapping, or the first one. */
export function outputSurface(cfg: KitchenConfig, id: string | null): OutputSurface | undefined {
  const all = mappableSurfaces(cfg)
  return all.find((s) => s.id === id) ?? all[0]
}

/** Walk the cabinet list in mapping order, wrapping at either end. */
export function adjacentCalibrationCabinet(cfg: KitchenConfig, id: string | null, direction: 1 | -1): string | null {
  const ids = cfg.cabinets.filter(canProject).map((cabinet) => cabinet.id)
  if (!ids.length) return null
  const current = outputSurface(cfg, id)?.id
  const index = ids.findIndex((cabinetId) => cabinetId === current)
  if (index === -1) return direction === 1 ? ids[0] : ids[ids.length - 1]
  return ids.length > 1 ? ids[(index + direction + ids.length) % ids.length] : null
}

export function stepCalibrationCabinet(direction: 1 | -1) {
  const { mode, cabinetId, draft } = useProjectorOutput.getState()
  if (mode !== 'calibrate' || draft) return
  const next = adjacentCalibrationCabinet(app.get().config, cabinetId, direction)
  if (next) useProjectorOutput.setState({ cabinetId: next, draft: null })
}

export function setRasterMapping(surfaceId: string, resolution: ProjectorSpec['resolution'], corners: Quad<Pixel> | null) {
  const { config } = app.get()
  if (!sameRasterResolution(config.projector.resolution, resolution) ||
    !mappableSurfaces(config).some((s) => s.id === surfaceId) ||
    (corners && !isRasterQuad(corners, resolution))) return

  const mappings = (config.rasterMappings ?? []).filter((m) =>
    m.surfaceId !== surfaceId || !sameRasterResolution(m.resolution, resolution))
  if (corners) {
    const mapping: RasterMapping = { surfaceId, resolution, corners }
    mappings.push(mapping)
  }
  app.setRasterMappings(mappings)
}

export function openProjectorWindow(): boolean {
  const { popup, mode } = useProjectorOutput.getState()
  if (popup && !popup.closed) {
    popup.focus()
    return true
  }
  const child = window.open('about:blank', '_blank', 'popup,width=960,height=600')
  if (!child) return false

  child.document.title = 'Hey Pantry · Projector output'
  child.document.body.style.cssText = 'margin:0;background:#000;overflow:hidden;color-scheme:dark;'
  const closeWithDashboard = () => child.close()
  window.addEventListener('pagehide', closeWithDashboard)
  child.addEventListener('pagehide', () => {
    window.removeEventListener('pagehide', closeWithDashboard)
    if (useProjectorOutput.getState().popup === child) useProjectorOutput.setState({ popup: null, draft: null })
  }, { once: true })
  useProjectorOutput.setState({ popup: child, mode: mode ?? 'calibrate' })
  return true
}

/**
 * The fixed surface the recipe goes to when output does not follow the
 * person: the picked surface, unless it is an animation-only door.
 */
export function recipeOutputSurface(cfg: KitchenConfig, id: string | null): OutputSurface | undefined {
  const surface = outputSurface(cfg, id)
  const cabinet = cfg.cabinets.find((c) => c.id === surface?.id)
  return cabinet && !canShowRecipe(cabinet) ? undefined : surface
}
