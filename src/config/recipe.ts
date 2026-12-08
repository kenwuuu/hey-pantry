import type { Recipe } from '../contracts/recipe'

/** Demo recipe used to exercise the projection pipeline. */
export const DEMO_RECIPE: Recipe = {
  id: 'shakshuka',
  title: 'Shakshuka',
  steps: [
    { index: 0, instruction: 'Dice the onion and slice the red pepper into strips.', ingredients: [{ name: 'Yellow onion', amount: '1' }, { name: 'Red pepper', amount: '1' }] },
    { index: 1, instruction: 'Warm olive oil in a wide pan over medium heat. Add onion and pepper.', ingredients: [{ name: 'Olive oil', amount: '2 tbsp' }], durationS: 360 },
    { index: 2, instruction: 'Stir in garlic, cumin, paprika and chili flakes until fragrant.', ingredients: [{ name: 'Garlic', amount: '3 cloves' }, { name: 'Ground cumin', amount: '1 tsp' }, { name: 'Smoked paprika', amount: '2 tsp' }, { name: 'Chili flakes', amount: '½ tsp' }], durationS: 60 },
    { index: 3, instruction: 'Pour in crushed tomatoes, season, and simmer until thickened.', ingredients: [{ name: 'Crushed tomatoes', amount: '800 g' }, { name: 'Sea salt', amount: '1 tsp' }], durationS: 600 },
    { index: 4, instruction: 'Make six wells in the sauce and crack an egg into each.', ingredients: [{ name: 'Eggs', amount: '6' }] },
    { index: 5, instruction: 'Cover and cook until the whites are just set.', ingredients: [], durationS: 420 },
    { index: 6, instruction: 'Finish with feta and parsley. Serve from the pan.', ingredients: [{ name: 'Feta', amount: '80 g' }, { name: 'Parsley', amount: 'handful' }] },
  ],
}
