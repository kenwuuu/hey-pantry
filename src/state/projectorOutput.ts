import { create } from 'zustand'
import type { Pixel, Quad } from '../contracts/geometry'
import type { KitchenConfig, ProjectorSpec, RasterMapping } from '../contracts/kitchen'
import { isRasterQuad, sameRasterResolution } from '../spatial/rasterMapping'
import { canProject } from '../spatial/surfaces'
import { app } from './store'

export type OutputMode = 'calibrate' | 'project' | 'blackout'

interface OutputState {
  mode: OutputMode | null
  cabinetId: string | null
  follow: boolean
  draft: RasterMapping | null
  popup: Window | null
}

export const useProjectorOutput = create<OutputState>()(() => ({
  mode: null, cabinetId: null, follow: false, draft: null, popup: null,
}))

export function outputCabinet(cfg: KitchenConfig, id: string | null) {
  return cfg.cabinets.find((c) => c.id === id && canProject(c)) ?? cfg.cabinets.find(canProject)
}

export function setRasterMapping(surfaceId: string, resolution: ProjectorSpec['resolution'], corners: Quad<Pixel> | null) {
  const { config } = app.get()
  if (!sameRasterResolution(config.projector.resolution, resolution) ||
    !config.cabinets.some((c) => c.id === surfaceId && canProject(c)) ||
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
