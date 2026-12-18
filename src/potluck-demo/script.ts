import risotto from './risotto.png'
import shortRibs from './short-ribs.png'
import type { AnimationTarget } from '../animation/surfaces'
import line1 from './voice/01e.mp3'
import line2 from './voice/02.mp3'
import line3 from './voice/03.mp3'
import line4 from './voice/04b.mp3'
import line5 from './voice/05.mp3'
import line6 from './voice/06a.mp3'

/** Everything that may need adjusting on set: lines, ingredients, dish cabinets and timings. */

export const potluckActive = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo') === 'potluck'

export type DishId = 'risotto' | 'ribs'
export type VisualId = DishId | 'shelves'
export const VISUAL_IDS: VisualId[] = ['risotto', 'ribs', 'shelves']

/** Where each dish goes if that cabinet is mapped and free; otherwise another mapped cabinet is used. */
export const DISHES: Record<DishId, { cabinetId: string; image: string }> = {
  risotto: { cabinetId: 'U2', image: risotto },
  ribs: { cabinetId: 'U3', image: shortRibs },
}

/** Ingredients that are stored together. `layout.ts` spreads these over every mapped cabinet, in this order. */
export const INGREDIENTS: string[][] = [
  ['Arborio rice', 'Sea salt', 'Black pepper'],
  ['Chicken broth'],
  ['Olive oil', 'White wine'],
  ['Portobello mushrooms', 'White mushrooms'],
  ['Shallots', 'Chives'],
  ['Butter', 'Parmesan'],
]

/** Fonts offered in the demo strip. All come with macOS; the first is the default. */
export const FONTS = [
  { label: 'Avenir Next', family: '"Avenir Next", sans-serif', weight: 600 },
  { label: 'Futura', family: 'Futura, sans-serif', weight: 500 },
  { label: 'Gill Sans', family: '"Gill Sans", sans-serif', weight: 600 },
  { label: 'Optima', family: 'Optima, sans-serif', weight: 700 },
  { label: 'Baskerville', family: 'Baskerville, serif', weight: 600 },
  { label: 'Rockwell', family: 'Rockwell, serif', weight: 400 },
  { label: 'Noteworthy', family: 'Noteworthy, cursive', weight: 700 },
]

export interface Beat {
  /** The line the person has just finished when this beat is triggered. */
  person?: string
  kitchen?: string
  /** Recorded version of the kitchen's line. */
  recording?: string
  sweep?: boolean
  /** Visuals on screen, with the delay in ms before each appears. Anything not listed fades out. */
  show?: Partial<Record<VisualId, number>>
  /** Replaces `show` with the recorded voice, whose words land at different times. */
  recordedShow?: Partial<Record<VisualId, number>>
  /** Wait this long before fading out anything not listed. */
  holdMs?: number
  fadeMs?: number
}

export const BEATS: Beat[] = [
  {},
  { person: 'Hey kitchen, you there?', kitchen: 'Yes, chef! What would you like to do today?', recording: line1 },
  {
    person: 'I need to make food for a Christmas potluck. What can we make?',
    kitchen: 'Let me take a look at what we have in stock.',
    recording: line2,
    sweep: true,
  },
  {
    kitchen: "Depending on how much time we have, I'd recommend truffle mushroom risotto or braised beef short ribs.",
    recording: line3,
    show: { risotto: 3200, ribs: 4700 }, // when Chrome's default voice (Samantha) names each dish
    recordedShow: { risotto: 3000, ribs: 5100 },
  },
  {
    person: "The party is in four hours, so let's keep it simple.",
    kitchen: 'Risotto it is. Your ingredients are here.',
    recording: line4,
    show: { risotto: 0, shelves: 1400 },
    recordedShow: { risotto: 0, shelves: 1800 }, // "Your ingredients"
    fadeMs: 1400, // long enough for the cabinets to light up one after another
  },
  {
    kitchen: "You'll be out of chicken broth and shallots after this. Want me to order more?",
    recording: line5,
    show: { risotto: 0, shelves: 0 },
  },
  {
    person: "Yeah, that'd be great.",
    kitchen: 'I checked your calendar, and I can schedule it to arrive after your client meeting tomorrow.',
    recording: line6,
    holdMs: 5600, // the line lasts 3.9 s recorded, 5.0 s in Chrome's voice
    fadeMs: 1500,
  },
]

export const SWEEP_TARGET: AnimationTarget = { kind: 'cabinets', projectableOnly: true }
/** Brightness of the grid left behind by the opening wave, so later waves stand out against it. */
export const GRID_LEVEL = 0.5
export const GRID_SETTLE_MS = 800

/** The bright background: near-white doors, with everything on them in dark versions of the theme colours. */
export const BRIGHT = { paper: '#e8fbff', grid: 'rgba(18, 150, 160, 0.35)', wave: '#0a8c96', voice: '#005f73', text: '#06283d', shelf: '#0a7f8c' }

export const FADE_MS = 700
export const DISH_TURN_MS = 12_000
/** One pass lasts 1.9 s; two cover the spoken line. */
export const SWEEP_PASSES = 2
