import { isGathering, recipeDefinition, recipeIngredients } from '../../config/recipe'
import type { Vec3 } from '../../contracts/geometry'
import { WALL_SURFACE_ID, type KitchenConfig } from '../../contracts/kitchen'
import type { TestPattern } from '../../contracts/telemetry'
import { findItem } from '../../inventory/status'
import type { AppState } from '../../state/store'
import { applianceBox, cabinetBox, locationLabel, surfaceFace } from '../../spatial/surfaces'
import { dot3, sub3, v3 } from '../../spatial/vec'
import { wallWindowCorners, wallWindowSize } from '../../spatial/wallSurface'
import { useWallWindow } from '../../state/wallWindow'
import type { ContentSpec, LocateCue } from './projectionContent'

/** Centre of any storage location (cabinet or appliance). */
export function locationCenter(cfg: KitchenConfig, id: string): Vec3 | null {
  const c = cfg.cabinets.find((x) => x.id === id)
  const a = cfg.appliances.find((x) => x.id === id)
  const b = c ? cabinetBox(c, cfg) : a ? applianceBox(a, cfg) : null
  if (!b) return null
  return v3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2)
}

export const LOCATE_WINDOW_MS = 7000

/** The item named by the most recent successful locate command, while its highlight is active. */
export function activeLocate(s: Pick<AppState, 'voice' | 'inventory' | 'frame'>) {
  const hl = s.frame?.selection.highlightId
  if (!hl) return null
  for (let i = s.voice.length - 1; i >= 0; i--) {
    const v = s.voice[i]
    if (v.intent.name === 'inventory.locate' && v.status === 'executed') {
      const it = findItem(s.inventory, String(v.intent.slots.item))
      return it && it.cabinetId === hl ? it : null
    }
  }
  return null
}

/** The gliding window on the wall band, as a face: size, centre and left-to-right axis. */
function wallFace(s: AppState) {
  const w = s.config.wallSurface
  if (!w) return null
  const { widthM, heightM } = wallWindowSize(w)
  const centre = useWallWindow.getState().centre ?? w.offset + w.width / 2
  const [tl, tr] = wallWindowCorners(s.config, w, centre)
  const len = Math.hypot(tr.x - tl.x, tr.y - tl.y) || 1
  return {
    contentWidth: widthM, contentHeight: heightM,
    center: v3((tl.x + tr.x) / 2, (tl.y + tr.y) / 2, (w.bottom + w.top) / 2),
    uAxis: v3((tr.x - tl.x) / len, (tr.y - tl.y) / len, 0),
  }
}

export function buildContentSpec(s: AppState, surfaceId: string | null, recipePreview = false, pattern?: TestPattern): ContentSpec | null {
  const wall = surfaceId === WALL_SURFACE_ID ? wallFace(s) : null
  const cab = wall ? null : s.config.cabinets.find((c) => c.id === surfaceId)
  if (!cab && !wall && !recipePreview) return null
  const face = cab ? surfaceFace(cab, s.config) : wall
  const lookup = recipePreview ? null : s.recipeLocations
  const locations: Record<string, string> = {}
  if (lookup) {
    for (const ingredient of lookup.ingredients) {
      locations[ingredient.name.toLowerCase()] = ingredient.locations.map(({ label, shelf }) => `${label}·${shelf}`).join(' / ') || 'Unknown'
    }
  } else {
    for (const it of s.inventory) locations[it.name.toLowerCase()] = `${locationLabel(s.config, it.cabinetId)}·${it.shelf + 1}`
  }
  let locate: LocateCue | null = null
  const item = recipePreview || lookup ? null : activeLocate(s)
  if (item && face) {
    const c = locationCenter(s.config, item.cabinetId)
    const offsetM = item.cabinetId === cab?.id || !c ? 0 : dot3(sub3(c, face.center), face.uAxis)
    locate = { item: item.name, cabinetId: locationLabel(s.config, item.cabinetId), shelf: item.shelf, offsetM }
  }
  const widthM = face?.contentWidth ?? 0.6
  const heightM = face?.contentHeight ?? 0.42
  const recipe = lookup?.recipe ?? recipeDefinition(s.recipe)
  return {
    recipe,
    stepIndex: lookup ? 0 : s.recipe?.stepIndex ?? 0,
    gather: lookup?.ingredients ?? (isGathering(s.recipe) ? recipeIngredients(recipe) : null),
    repeatId: s.recipe?.repeatId,
    surfaceLabel: cab || wall ? `${cab?.label ?? 'WALL'} · ${(widthM * 100).toFixed(0)}×${(heightM * 100).toFixed(0)} cm` : '',
    widthM,
    heightM,
    pattern: pattern ?? (recipePreview ? 'none' : s.frame?.projector.testPattern ?? 'none'),
    locate,
    locations,
    style: s.projectionStyle,
  }
}

/** Cheap key that changes whenever the rendered content would. */
export function contentKey(spec: ContentSpec | null): string {
  if (!spec) return 'none'
  const { style, pattern } = spec
  return [
    spec.stepIndex, spec.repeatId, JSON.stringify(spec.gather), spec.surfaceLabel, spec.widthM, spec.heightM, pattern,
    spec.recipe.title, spec.recipe.steps.length, JSON.stringify(spec.recipe.steps[spec.stepIndex]),
    spec.locate?.item ?? '', spec.locate?.offsetM.toFixed(2) ?? '', JSON.stringify(spec.locations),
    style.font, style.accent, style.textScale, style.showIngredients, style.showTimer,
  ].join('#')
}
