import { useMemo } from 'react'
import { DEMO_RECIPE } from '../../config/recipe'
import { taskSurfaceIds } from '../../inventory/taskSurfaces'
import { useApp } from '../../state/store'

/** Cabinets holding the current recipe step's ingredients (the selector's recipe hint). */
export function useTaskSurfaceIds(): string[] {
  const step = useApp((s) => s.recipe?.stepIndex ?? 0)
  const inventory = useApp((s) => s.inventory)
  return useMemo(() => taskSurfaceIds(DEMO_RECIPE, step, inventory), [step, inventory])
}
