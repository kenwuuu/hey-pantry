export interface RecipeIngredient {
  name: string
  amount: string
}

export interface RecipeStep {
  index: number
  instruction: string
  /** Inventory item names used in this step, with amounts. */
  ingredients: RecipeIngredient[]
  /** Optional duration cue shown on the projection, seconds. */
  durationS?: number
}

export interface Recipe {
  id: string
  title: string
  steps: RecipeStep[]
}

/**
 * `gather`: collecting every ingredient before cooking starts (a recipe starts
 * here). `cook`: working through the steps. Next from gather goes to step one;
 * Previous from step one goes back to gather.
 */
export type RecipePhase = 'gather' | 'cook'

export interface RecipeProgress {
  recipeId: string
  /** Absent from older backends: treat as `cook`. */
  phase?: RecipePhase
  /** Current step while cooking; 0 while gathering. */
  stepIndex: number
  /** Current recipe sent by providers that support custom recipes. */
  definition?: Recipe
  /** Advances on each repeat so renderers can redraw the same instruction. */
  repeatId?: number
}
