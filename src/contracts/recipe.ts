export interface RecipeStep {
  index: number
  instruction: string
  /** Inventory item names used in this step, with amounts. */
  ingredients: { name: string; amount: string }[]
  /** Optional duration cue shown on the projection, seconds. */
  durationS?: number
}

export interface Recipe {
  id: string
  title: string
  steps: RecipeStep[]
}

export interface RecipeProgress {
  recipeId: string
  stepIndex: number
  /** Current recipe sent by providers that support custom recipes. */
  definition?: Recipe
  /** Advances on each repeat so renderers can redraw the same instruction. */
  repeatId?: number
}
