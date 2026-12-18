import { describe, expect, it } from 'vitest'
import { animationSurfaces } from '../animation/surfaces'
import { createDefaultKitchen } from '../config/defaultKitchen'
import type { KitchenConfig } from '../contracts/kitchen'
import { mappableSurfaces, recipeOutputSurface } from '../state/projectorOutput'
import { voiceCabinets } from '../voiceviz/projectionSettings'
import { checkSpec } from './specCheck'
import { canProject, canShowRecipe, projectableSurfaces, recipeSurfaces } from './surfaces'

const base = createDefaultKitchen()
const animationOnly = (cfg: KitchenConfig, ids: string[]): KitchenConfig => ({
  ...cfg,
  cabinets: cfg.cabinets.map((c) => ids.includes(c.id) ? { ...c, recipeContent: false } : c),
})

describe('animation-only cabinets', () => {
  it('every projectable door shows the recipe by default', () => {
    expect(recipeSurfaces(base).map((f) => f.id)).toEqual(projectableSurfaces(base).map((f) => f.id))
  })

  it('keeps an animation-only door out of recipe placement', () => {
    const cfg = animationOnly(base, ['U1'])
    const u1 = cfg.cabinets.find((c) => c.id === 'U1')!
    expect(canProject(u1)).toBe(true)
    expect(canShowRecipe(u1)).toBe(false)
    expect(recipeSurfaces(cfg).some((f) => f.id === 'U1')).toBe(false)
    expect(recipeOutputSurface(cfg, 'U1')).toBeUndefined()
    expect(recipeOutputSurface(cfg, 'U2')?.id).toBe('U2')
  })

  it('still maps, animates and carries voice feedback on an animation-only door', () => {
    const cfg = animationOnly(base, ['U1'])
    expect(mappableSurfaces(cfg).some((s) => s.id === 'U1')).toBe(true)
    expect(animationSurfaces(cfg).find((s) => s.id === 'U1')?.projectable).toBe(true)
    expect(voiceCabinets(cfg).some((c) => c.id === 'U1')).toBe(true)
  })

  it('flags a kitchen where no door can show the recipe', () => {
    const ids = projectableSurfaces(base).map((f) => f.id)
    const issues = checkSpec(animationOnly(base, ids), (m) => `${m} m`)
    expect(issues.some((i) => i.level === 'bad' && /No door can show the recipe/.test(i.message))).toBe(true)
    expect(checkSpec(base, (m) => `${m} m`).some((i) => /No door can show the recipe/.test(i.message))).toBe(false)
  })
})
