import type { InventoryItem } from '../contracts/inventory'
import type { Recipe } from '../contracts/recipe'
import { findItem } from './status'

/**
 * Cabinets holding an ingredient of the given recipe step, for the selector's
 * `taskHint` rule. Ingredients are matched to inventory by name; items stored
 * in appliances or unknown places are left out by the selector itself.
 */
export function taskSurfaceIds(recipe: Recipe, stepIndex: number, items: InventoryItem[]): string[] {
  const step = recipe.steps[stepIndex]
  if (!step) return []
  const ids = new Set<string>()
  for (const ing of step.ingredients) {
    const it = findItem(items, ing.name)
    if (it) ids.add(it.cabinetId)
  }
  return [...ids]
}
