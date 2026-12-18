import type { KitchenConfig } from '../contracts/kitchen'
import { voiceCabinets, voiceTarget, type VoiceProjection } from '../voiceviz/projectionSettings'
import { DISHES, INGREDIENTS, type DishId } from './script'

/** One cabinet's shelves from top to bottom, each a list of ingredient names. */
export type Shelves = string[][]

export interface Layout {
  dishes: Partial<Record<DishId, string>>
  shelves: { cabinetId: string; shelves: Shelves }[]
}

const countItems = (shelves: Shelves) => shelves.flat().length

/**
 * Spread the ingredient groups over `count` cabinets without dropping any. With cabinets to spare,
 * the largest groups split between neighbours; with too few, neighbouring groups share a cabinet.
 */
export function spreadIngredients(count: number): Shelves[] {
  if (count < 1) return []
  const cabinets: Shelves[] = INGREDIENTS.map((group) => [group])
  while (cabinets.length < count) {
    const largest = cabinets.reduce((best, c, i) => countItems(c) > countItems(cabinets[best]) ? i : best, 0)
    const [group] = cabinets[largest]
    if (group.length < 2) break
    const half = Math.floor(group.length / 2)
    cabinets.splice(largest, 1, [group.slice(0, half)], [group.slice(half)])
  }
  while (cabinets.length > count) {
    const pairSize = (i: number) => countItems(cabinets[i]) + countItems(cabinets[i + 1])
    let smallest = 0
    for (let i = 1; i < cabinets.length - 1; i++) if (pairSize(i) < pairSize(smallest)) smallest = i
    cabinets.splice(smallest, 2, [...cabinets[smallest], ...cabinets[smallest + 1]])
  }
  return cabinets
}

/** Use every mapped cabinet, leaving the voice visual's own cabinet clear when there is another. */
export function layoutFor(config: KitchenConfig, voice: Pick<VoiceProjection, 'enabled' | 'cabinetId'>): Layout {
  const mapped = voiceCabinets(config).filter((c) => c.mapped).map((c) => c.id)
  const voiceId = voice.enabled ? voiceTarget(config, voice.cabinetId)?.id : undefined
  const clear = mapped.filter((id) => id !== voiceId)
  const free = clear.length ? clear : mapped

  const pick = (preferred: string, taken?: string) => {
    const options = free.filter((id) => id !== taken)
    return options.includes(preferred) ? preferred : options[0]
  }
  const risotto = pick(DISHES.risotto.cabinetId)
  const ribs = pick(DISHES.ribs.cabinetId, risotto)
  // The ribs have faded by the time the shelves appear, so their cabinet is free again.
  const shelfCabinets = free.filter((id) => id !== risotto)
  return {
    dishes: { risotto, ribs },
    shelves: spreadIngredients(shelfCabinets.length).map((shelves, i) => ({ cabinetId: shelfCabinets[i], shelves })),
  }
}
