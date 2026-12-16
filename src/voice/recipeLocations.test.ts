import { afterEach, expect, it } from 'vitest'
import { DEMO_RECIPE } from '../config/recipe'
import { getProvider, inventoryRepo, startProvider } from '../state/runtime'
import { app } from '../state/store'
import { buildContentSpec } from '../ui/common/content'
import { parseUtterance } from './parser'
import { matchRecipes } from './recipeLocations'

afterEach(() => getProvider()?.stop())

it('resolves the named recipe through the dashboard voice path and projects its stored locations', async () => {
  startProvider('simulation')
  const other = { ...DEMO_RECIPE, id: 'other', title: 'Other recipe' }
  app.get().send({ type: 'recipe.load', recipe: other })
  app.get().send({ type: 'recipe.setStep', stepIndex: 2 })
  const currentRecipe = app.get().recipe

  const items = await inventoryRepo.list()
  const oil = items.find((item) => item.name === 'Vegetable oil')!
  await inventoryRepo.upsert({ ...oil, id: 'backup-oil', cabinetId: 'P1', shelf: 1 })
  await inventoryRepo.remove(items.find((item) => item.name === 'Green onions')!.id)

  const transcript = 'Where are the ingredients for shrimp fried rice?'
  app.get().send({ type: 'voice.utterance', transcript, asrConfidence: 0.97 })
  await Promise.resolve()

  expect(app.get().recipe).toBe(currentRecipe)
  expect(app.get().voice.at(-1)).toMatchObject({ transcript, asrConfidence: 0.97, status: 'executed' })
  expect(app.get().voice.at(-1)?.action).toContain("I don't have a recorded location for Green onions.")
  expect(app.get().recipeLocations?.recipe.id).toBe(DEMO_RECIPE.id)
  expect(app.get().recipeLocations?.ingredients.find((item) => item.name === 'Vegetable oil')).toMatchObject({
    amount: '3 tbsp', locations: [{ label: 'U4', shelf: 1 }, { label: 'P1', shelf: 2 }],
  })
  const projection = buildContentSpec(app.get(), 'U3')
  expect(projection?.locations).toMatchObject({ 'vegetable oil': 'U4·1 / P1·2', 'green onions': 'Unknown' })
  expect(projection?.recipe.title).toBe(DEMO_RECIPE.title)
  expect(buildContentSpec(app.get(), 'U3', true)?.recipe.title).toBe(other.title)
})

it('keeps recipe title search distinct from active-recipe and individual item queries', () => {
  const active = { ...DEMO_RECIPE, id: 'other', title: 'Egg fried rice' }
  expect(matchRecipes('fried rice', active)).toEqual([active, DEMO_RECIPE])
  expect(matchRecipes('the shrimp fried rice recipe', active)).toEqual([DEMO_RECIPE])
  expect(matchRecipes('this recipe', active)).toEqual([active])
  expect(matchRecipes('mushroom risotto', active)).toEqual([])
  expect(parseUtterance('Hey, where are the ingredients for this recipe?').slots).toEqual({ recipe: 'this recipe' })
  expect(parseUtterance('Where is the cumin?').name).toBe('inventory.locate')
})
