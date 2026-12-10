import type { Recipe, RecipeIngredient, RecipeProgress } from '../contracts/recipe'
import recipe from './shrimp-fried-rice.json'

/** Demo recipe shared by the dashboard and the LIVE backend. */
export const DEMO_RECIPE: Recipe = recipe

export const recipeDefinition = (progress: RecipeProgress | null): Recipe => progress?.definition ?? DEMO_RECIPE

/** Collecting ingredients before step one. Progress without a phase is cooking (older backends). */
export const isGathering = (progress: RecipeProgress | null | undefined): boolean => progress?.phase === 'gather'

const FRACTIONS: Record<string, number> = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 }

/** "1 tbsp" → { n: 1, unit: "tbsp" }; null for amounts like "handful" or "4 cups cooked". */
function parseAmount(amount: string): { n: number; unit: string } | null {
  const m = amount.trim().match(/^(\d+(?:\.\d+)?)?\s*([¼½¾⅓⅔])?\s*([a-z]*)$/i)
  if (!m || (!m[1] && !m[2])) return null
  return { n: (m[1] ? Number(m[1]) : 0) + (m[2] ? FRACTIONS[m[2]] : 0), unit: m[3].toLowerCase() }
}

function formatAmount(n: number, unit: string): string {
  const whole = Math.floor(n + 1e-9)
  const frac = Object.entries(FRACTIONS).find(([, v]) => Math.abs(n - whole - v) < 1e-6)?.[0]
  const num = frac ? `${whole || ''}${frac}` : Number(n.toFixed(2)).toString()
  return unit ? `${num} ${unit}` : num
}

/**
 * Every ingredient of the recipe in first-use order, one row per name. Amounts
 * in the same unit are added up ("1 tbsp" ×3 → "3 tbsp"); others are joined.
 */
export function recipeIngredients(recipe: Recipe): RecipeIngredient[] {
  const rows = new Map<string, { name: string; amounts: string[] }>()
  for (const step of recipe.steps) {
    for (const ing of step.ingredients) {
      const key = ing.name.trim().toLowerCase()
      const row = rows.get(key) ?? { name: ing.name, amounts: [] }
      if (ing.amount) row.amounts.push(ing.amount)
      rows.set(key, row)
    }
  }
  return [...rows.values()].map(({ name, amounts }) => {
    const parsed = amounts.map(parseAmount)
    const unit = parsed[0]?.unit
    const summable = amounts.length > 1 && parsed.every((p) => p && p.unit === unit)
    return { name, amount: summable ? formatAmount(parsed.reduce((t, p) => t + p!.n, 0), unit!) : amounts.join(' + ') }
  })
}

/** Validates a file or editor draft and derives step indices from the supplied order. */
export function parseRecipe(input: unknown, id: string): Recipe {
  if (!input || typeof input !== 'object' || !('title' in input) || !('steps' in input)) {
    throw new Error('A recipe needs a title and a steps array.')
  }
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!title || title.length > 120) throw new Error('Enter a recipe title of 1–120 characters.')
  if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > 100) throw new Error('A recipe needs 1–100 steps.')

  const steps = input.steps.map((step, index) => {
    const number = index + 1
    const instruction = typeof step?.instruction === 'string' ? step.instruction.trim() : ''
    if (!instruction || instruction.length > 2000) throw new Error(`Enter an instruction of 1–2,000 characters for step ${number}.`)
    const durationS = step.durationS ?? undefined
    if (durationS !== undefined && (!Number.isInteger(durationS) || durationS < 1 || durationS > 86400)) {
      throw new Error(`Step ${number} needs a duration from 1 to 86,400 seconds, or no duration.`)
    }
    const entries: unknown = step.ingredients === undefined ? [] : step.ingredients
    if (!Array.isArray(entries) || entries.length > 30) throw new Error(`Step ${number} accepts up to 30 ingredients.`)
    const ingredients = entries.map((entry) => {
      const name = typeof entry?.name === 'string' ? entry.name.trim() : ''
      const amount = entry?.amount === undefined ? '' : typeof entry.amount === 'string' ? entry.amount.trim() : null
      if (!name || name.length > 120 || amount === null || amount.length > 80) {
        throw new Error(`Check the ingredient names and amounts in step ${number}.`)
      }
      return { name, amount }
    })
    return { index, instruction, ingredients, ...(durationS === undefined ? {} : { durationS }) }
  })
  return { id, title, steps }
}
