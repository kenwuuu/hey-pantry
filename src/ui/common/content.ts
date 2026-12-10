import { isGathering, recipeDefinition, recipeIngredients } from '../../config/recipe'
import type { Vec3 } from '../../contracts/geometry'
import type { KitchenConfig } from '../../contracts/kitchen'
import type { TestPattern } from '../../contracts/telemetry'
import { findItem } from '../../inventory/status'
import type { AppState } from '../../state/store'
import { applianceBox, cabinetBox, surfaceFace } from '../../spatial/surfaces'
import { dot3, sub3, v3 } from '../../spatial/vec'
import type { ContentSpec, LocateCue } from './projectionContent'

/** Centre of any storage location (cabinet or appliance). */
export function locationCenter(cfg: KitchenConfig, id: string): Vec3 | null {
  const c = cfg.cabinets.find((x) => x.id === id)
  const a = cfg.appliances.find((x) => x.id === id)
  const b = c ? cabinetBox(c, cfg) : a ? applianceBox(a, cfg) : null
  if (!b) return null
  return v3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2)
}

export function locationLabel(cfg: KitchenConfig, id: string): string {
  return cfg.cabinets.find((x) => x.id === id)?.label ?? cfg.appliances.find((x) => x.id === id)?.label ?? id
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

export function buildContentSpec(s: AppState, surfaceId: string | null, recipePreview = false, pattern?: TestPattern): ContentSpec | null {
  const cab = s.config.cabinets.find((c) => c.id === surfaceId)
  if (!cab && !recipePreview) return null
  const face = cab ? surfaceFace(cab, s.config) : null
  const locations: Record<string, string> = {}
  for (const it of s.inventory) locations[it.name.toLowerCase()] = `${locationLabel(s.config, it.cabinetId)}·${it.shelf + 1}`
  let locate: LocateCue | null = null
  const item = recipePreview ? null : activeLocate(s)
  if (item && face && cab) {
    const c = locationCenter(s.config, item.cabinetId)
    const offsetM = item.cabinetId === cab.id || !c ? 0 : dot3(sub3(c, face.center), face.uAxis)
    locate = { item: item.name, cabinetId: locationLabel(s.config, item.cabinetId), shelf: item.shelf, offsetM }
  }
  const widthM = face?.contentWidth ?? 0.6
  const heightM = face?.contentHeight ?? 0.42
  const recipe = recipeDefinition(s.recipe)
  return {
    recipe,
    stepIndex: s.recipe?.stepIndex ?? 0,
    gather: isGathering(s.recipe) ? recipeIngredients(recipe) : null,
    repeatId: s.recipe?.repeatId,
    surfaceLabel: cab ? `${cab.label} · ${(widthM * 100).toFixed(0)}×${(heightM * 100).toFixed(0)} cm` : '',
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
    spec.locate?.item ?? '', spec.locate?.offsetM.toFixed(2) ?? '', Object.values(spec.locations).join('|'),
    style.font, style.accent, style.textScale, style.showIngredients, style.showTimer,
  ].join('#')
}
