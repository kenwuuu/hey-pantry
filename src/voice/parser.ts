import type { ParsedIntent } from '../contracts/voice'

/**
 * Rule-based intent parser for the kitchen command grammar. The production
 * backend runs the same grammar after ASR; the simulator uses this copy.
 */

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  twelve: 12, twenty: 20, fifty: 50, hundred: 100, half: 0.5,
}

const UNIT_ALIASES: Record<string, string> = {
  g: 'g', gram: 'g', grams: 'g', kg: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  ml: 'ml', millilitre: 'ml', milliliters: 'ml', millilitres: 'ml', milliliter: 'ml',
  l: 'l', litre: 'l', liter: 'l', litres: 'l', liters: 'l',
  can: 'pcs', cans: 'pcs', jar: 'pcs', jars: 'pcs', piece: 'pcs', pieces: 'pcs', bag: 'pcs', bags: 'pcs', box: 'pcs', boxes: 'pcs', bottle: 'pcs', bottles: 'pcs',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', cup: 'cup', cups: 'cup',
}

const STEP_ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, last: -1 }

function toNumber(w: string | undefined): number | null {
  if (!w) return null
  const n = Number(w)
  if (Number.isFinite(n)) return n
  return NUMBER_WORDS[w] ?? null
}

function clean(s: string): string {
  return s.toLowerCase().replace(/[.,!?]/g, '').replace(/\s+/g, ' ').trim().replace(/^(hey pantry|hey|pantry|okay|ok)\s+/, '')
}

const stripArticles = (s: string) => s.replace(/^(the|some|a|an|my|of)\s+/, '').replace(/^(the|some)\s+/, '').trim()

/** Splits "200 grams of rice" / "two cans of chickpeas" / "rice" into amount, unit, item. */
function parseAmount(phrase: string): { qty: number | null; unit: string | null; item: string } {
  const words = phrase.split(' ')
  let i = 0
  let qty = toNumber(words[0])
  if (qty !== null) i++
  let unit: string | null = null
  if (words[i] && UNIT_ALIASES[words[i]]) {
    unit = UNIT_ALIASES[words[i]]
    i++
  }
  if (words[i] === 'of') i++
  if (qty === null && unit) qty = 1
  return { qty, unit, item: stripArticles(words.slice(i).join(' ')) }
}

export function parseUtterance(raw: string): ParsedIntent {
  const s = clean(raw)
  let m: RegExpMatchArray | null

  if (/^trace (?:all )?(?:the )?cabinets$/.test(s)) return { name: 'animation.trace', slots: {}, confidence: 0.97 }
  if (/^trace (?:the )?(?:individual cabinets|cabinets individually)$/.test(s)) return { name: 'animation.trace', slots: { mode: 'individual' }, confidence: 0.97 }
  if (/^trace (?:the )?cabinet groups$/.test(s)) return { name: 'animation.trace', slots: {}, confidence: 0.97 }
  if ((m = s.match(/^play (?:a |the )?(wave|ripple)(?: (?:on|across) (?:the )?(.+?))?(?: (and hold))?$/))) {
    const slots: ParsedIntent['slots'] = {}
    if (m[2]) slots.surface = m[2].replace(/^cabinet /, '')
    if (m[3]) slots.mode = 'hold'
    return { name: m[1] === 'wave' ? 'animation.wave' : 'animation.ripple', slots, confidence: 0.96 }
  }

  if (/^(next|next step|go on|continue|what's next|whats next|done)$/.test(s)) return { name: 'recipe.next', slots: {}, confidence: 0.97 }
  if (/^(back|go back|previous( step)?|last step)$/.test(s)) return { name: 'recipe.previous', slots: {}, confidence: 0.95 }
  if (/^(repeat|say that again|repeat (that|step)|again)$/.test(s)) return { name: 'recipe.repeat', slots: {}, confidence: 0.95 }
  if (/^((show |back to )?(me )?(the )?ingredients( list)?|gather( (the )?ingredients)?|what do i need)$/.test(s)) return { name: 'recipe.gather', slots: {}, confidence: 0.93 }
  if ((m = s.match(/^(?:go to |show |jump to )?step (\w+)$/)) || (m = s.match(/^(?:go to |show )the (\w+) step$/))) {
    const n = toNumber(m[1]) ?? STEP_ORDINALS[m[1]] ?? null
    if (n !== null) return { name: 'recipe.goto', slots: { step: n }, confidence: 0.93 }
  }

  if ((m = s.match(/^where are (?:the )?ingredients for (.+)$/))) {
    return { name: 'recipe.ingredientLocations', slots: { recipe: m[1] }, confidence: 0.95 }
  }
  if ((m = s.match(/^where(?:'s| is| are| did i put)? (?:the |my )?(.+?)(?: kept| stored)?$/))) {
    return { name: 'inventory.locate', slots: { item: stripArticles(m[1]) }, confidence: 0.92 }
  }
  if ((m = s.match(/^(?:find|locate) (?:the |my )?(.+)$/))) return { name: 'inventory.locate', slots: { item: stripArticles(m[1]) }, confidence: 0.9 }

  if ((m = s.match(/^(?:add|put|store|i bought) (.+?)(?: (?:to|in|into) (?:cabinet |the )?(\w+))?$/))) {
    const a = parseAmount(m[1])
    const slots: Record<string, string | number> = { item: a.item, qty: a.qty ?? 1 }
    if (a.unit) slots.unit = a.unit
    if (m[2]) slots.location = m[2].toUpperCase()
    return { name: 'inventory.add', slots, confidence: 0.9 }
  }
  if ((m = s.match(/^(?:i )?used (?:up )?(?:the )?last (?:of )?(?:the )?(.+)$/)) || (m = s.match(/^(?:we're|we are|i'm|im) out of (.+)$/))) {
    return { name: 'inventory.use', slots: { item: stripArticles(m[1]), all: 1 }, confidence: 0.9 }
  }
  if ((m = s.match(/^(?:i )?(?:use|used|take|took|remove) (.+)$/))) {
    const a = parseAmount(m[1])
    const slots: Record<string, string | number> = { item: a.item, qty: a.qty ?? 1 }
    if (a.unit) slots.unit = a.unit
    return { name: 'inventory.use', slots, confidence: 0.88 }
  }

  if ((m = s.match(/^(?:project|show it|show) (?:on|onto|at) (?:cabinet |the )?(\w+)$/)) || (m = s.match(/^(?:lock|pin) (?:to|on) (?:cabinet )?(\w+)$/))) {
    return { name: 'projection.pin', slots: { surface: m[1].toUpperCase() }, confidence: 0.91 }
  }
  if (/^(lock here|pin here|stay here|keep it here)$/.test(s)) return { name: 'projection.pin', slots: { surface: 'HERE' }, confidence: 0.92 }
  if (/^(follow me|unlock|unpin|release( projection)?)$/.test(s)) return { name: 'projection.release', slots: {}, confidence: 0.94 }

  if ((m = s.match(/^(?:turn )?(?:the )?lights? (on|off)$/)) || (m = s.match(/^turn (on|off) (?:the )?lights?$/))) {
    return { name: 'lights.set', slots: { on: m[1] === 'on' ? 1 : 0 }, confidence: 0.95 }
  }
  if ((m = s.match(/^(?:dim|set|brighten) (?:the )?lights? (?:to )?(\d+)(?: ?%| percent)?$/))) {
    return { name: 'lights.set', slots: { on: 1, brightness: Math.min(100, Number(m[1])) / 100 }, confidence: 0.93 }
  }
  if (/^dim (?:the )?lights?$/.test(s)) return { name: 'lights.set', slots: { on: 1, brightness: 0.3 }, confidence: 0.9 }

  return { name: 'unknown', slots: {}, confidence: 0.2 }
}

/** Example utterances surfaced as one-tap injections in simulation. */
export const SAMPLE_UTTERANCES = [
  'Where are the ingredients for shrimp fried rice?',
  'Trace the cabinets',
  'Trace individual cabinets',
  'Play a wave on the cabinets',
  'Play a wave on cabinet U2',
  'Play a ripple on the cabinets',
  'Play a ripple and hold',
  'next step',
  'previous step',
  'go to step 3',
  'where is the cumin',
  'where are the crushed tomatoes',
  'add two cans of chickpeas',
  'used 200 grams of basmati rice',
  "we're out of olive oil",
  'lock here',
  'follow me',
  'project on P1',
  'dim the lights to 30 percent',
  'lights on',
]
