import { DEMO_RECIPE, recipeIngredients } from '../config/recipe'
import type { InventoryItem } from '../contracts/inventory'
import type { KitchenConfig } from '../contracts/kitchen'
import type { Recipe, RecipeIngredient } from '../contracts/recipe'
import { locationLabel } from '../spatial/surfaces'

interface IngredientLocation {
  cabinetId: string
  label: string
  /** Display shelf number, counting from one. */
  shelf: number
}

export interface RecipeLocations {
  recipe: Recipe
  ingredients: (RecipeIngredient & { locations: IngredientLocation[] })[]
}

const normalizeTitle = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const normalizeIngredient = (name: string) => name.toLowerCase().trim().replace(/\s+/g, ' ')

export function matchRecipes(query: string, active: Recipe | null): Recipe[] {
  if (query === 'this recipe') return active ? [active] : []
  const title = normalizeTitle(query)
  if (!title) return []
  const recipes = active ? [active] : []
  if (active?.id !== DEMO_RECIPE.id && normalizeTitle(active?.title ?? '') !== normalizeTitle(DEMO_RECIPE.title)) recipes.push(DEMO_RECIPE)
  const exact = recipes.filter((recipe) => normalizeTitle(recipe.title) === title)
  if (exact.length) return exact
  const phrase = title.replace(/^the /, '').replace(/ recipe$/, '')
  return recipes.filter((recipe) => ` ${normalizeTitle(recipe.title)} `.includes(` ${phrase} `))
}

export function recipeLocations(recipe: Recipe, inventory: InventoryItem[], config: KitchenConfig): RecipeLocations {
  const ingredients = recipeIngredients(recipe).map((ingredient) => {
    const name = normalizeIngredient(ingredient.name)
    const locations = new Map<string, IngredientLocation>()
    for (const item of inventory) {
      if (!item.cabinetId.trim() || normalizeIngredient(item.name) !== name) continue
      locations.set(`${item.cabinetId}/${item.shelf}`, {
        cabinetId: item.cabinetId, label: locationLabel(config, item.cabinetId), shelf: item.shelf + 1,
      })
    }
    return { ...ingredient, locations: [...locations.values()] }
  })
  return { recipe, ingredients }
}

export function describeRecipeLocations({ recipe, ingredients }: RecipeLocations): string {
  if (!ingredients.length) return `${recipe.title} has no listed ingredients.`
  const groups = new Map<string, string[]>()
  const unknown: string[] = []
  for (const { name, locations } of ingredients) {
    if (!locations.length) unknown.push(name)
    for (const { label, shelf } of locations) {
      const spokenLabel = /^[a-z]\d+$/i.test(label) ? `cabinet ${label[0]} ${label.slice(1)}` : label
      const key = `${spokenLabel}, shelf ${shelf}`
      const names = groups.get(key) ?? []
      names.push(name)
      groups.set(key, names)
    }
  }
  const list = new Intl.ListFormat('en', { type: 'conjunction' })
  const lines = [...groups].map(([location, names]) => `${location}: ${list.format(names)}.`)
  if (unknown.length) lines.push(`I don't have a recorded location for ${list.format(unknown)}.`)
  return `For ${recipe.title}: ${lines.join(' ')}`
}
