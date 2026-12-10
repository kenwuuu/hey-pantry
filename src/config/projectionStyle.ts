/** Kitchen colours for headings, progress and storage tags on the projected recipe. */
export const RECIPE_ACCENTS = {
  tomato: '#f05a3c',
  saffron: '#f2b23a',
  basil: '#7fb85e',
  cream: '#f6ead2',
} as const

export const RECIPE_TEXT_SCALES = [0.85, 1, 1.15, 1.3] as const

export interface ProjectionStyle {
  font: 'sans' | 'mono'
  accent: keyof typeof RECIPE_ACCENTS
  textScale: (typeof RECIPE_TEXT_SCALES)[number]
  showIngredients: boolean
  showTimer: boolean
}

export const DEFAULT_PROJECTION_STYLE: ProjectionStyle = {
  font: 'sans',
  accent: 'tomato',
  textScale: 1,
  showIngredients: true,
  showTimer: true,
}

const STORAGE_KEY = 'heypantry.projectionStyle.v1'

export function loadProjectionStyle(): ProjectionStyle {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<ProjectionStyle> | null
    if (saved) {
      const defaults = DEFAULT_PROJECTION_STYLE
      return {
        font: saved.font === 'mono' ? 'mono' : defaults.font,
        accent: saved.accent && Object.hasOwn(RECIPE_ACCENTS, saved.accent) ? saved.accent : defaults.accent,
        textScale: RECIPE_TEXT_SCALES.find((scale) => scale === saved.textScale) ?? defaults.textScale,
        showIngredients: typeof saved.showIngredients === 'boolean' ? saved.showIngredients : defaults.showIngredients,
        showTimer: typeof saved.showTimer === 'boolean' ? saved.showTimer : defaults.showTimer,
      }
    }
  } catch {
    // The dashboard can still render when browser storage is unavailable.
  }
  return DEFAULT_PROJECTION_STYLE
}

export function saveProjectionStyle(style: ProjectionStyle) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(style))
  } catch {
    // The current dashboard keeps the style in memory.
  }
}
