import type { Recipe, RecipeProgress } from '../contracts/recipe'
import recipe from './shakshuka.json'

/** Demo recipe shared by the dashboard and the LIVE backend. */
export const DEMO_RECIPE: Recipe = recipe

export const recipeDefinition = (progress: RecipeProgress | null): Recipe => progress?.definition ?? DEMO_RECIPE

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
