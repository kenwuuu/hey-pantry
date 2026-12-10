import { useMemo } from 'react'
import { isGathering, recipeDefinition } from '../../config/recipe'
import { taskSurfaceIds } from '../../inventory/taskSurfaces'
import { useApp } from '../../state/store'

/** Cabinets holding the current recipe step's ingredients, or all of them while gathering (the selector's recipe hint). */
export function useTaskSurfaceIds(): string[] {
  const step = useApp((s) => s.recipe?.stepIndex ?? 0)
  const recipe = useApp((s) => recipeDefinition(s.recipe))
  const gathering = useApp((s) => isGathering(s.recipe))
  const inventory = useApp((s) => s.inventory)
  return useMemo(() => taskSurfaceIds(recipe, step, inventory, gathering), [recipe, step, inventory, gathering])
}
