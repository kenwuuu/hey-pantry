import type { Vec2 } from '../contracts/geometry'

export interface Waypoint {
  at: Vec2
  /** Time spent working at the waypoint, ms. */
  dwellMs: number
  note: string
  /** Point the operator turns to look at while working here. Default: the nearest counter. */
  face?: Vec2
}

export interface Scenario {
  id: string
  label: string
  description: string
  /** Fixed loop of waypoints; `wander` scenarios generate targets instead. */
  waypoints?: Waypoint[]
  wander?: boolean
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'recipe-walk',
    label: 'Recipe walk',
    description: 'Fridge → sink → prep → range → pantry → side counter, with work pauses.',
    waypoints: [
      { at: { x: 3.55, y: 1.25 }, dwellMs: 2500, note: 'fridge' },
      { at: { x: 1.2, y: 0.86 }, dwellMs: 4000, note: 'sink' },
      { at: { x: 1.78, y: 0.86 }, dwellMs: 3500, note: 'prep U3' },
      { at: { x: 2.48, y: 0.9 }, dwellMs: 5000, note: 'range' },
      { at: { x: 3.3, y: 1.4 }, dwellMs: 3000, note: 'pantry P1' },
      { at: { x: 0.92, y: 1.55 }, dwellMs: 4000, note: 'side counter U5/U6' },
    ],
  },
  {
    id: 'boundary-probe',
    label: 'Boundary probe',
    description: 'Sways across the U2/U3 boundary to exercise hysteresis and dwell.',
    waypoints: [
      { at: { x: 1.32, y: 0.88 }, dwellMs: 400, note: 'U2 side' },
      { at: { x: 1.5, y: 0.88 }, dwellMs: 400, note: 'U3 side' },
      { at: { x: 1.34, y: 0.88 }, dwellMs: 300, note: 'U2 side' },
      { at: { x: 1.47, y: 0.88 }, dwellMs: 500, note: 'U3 side' },
      { at: { x: 1.9, y: 0.88 }, dwellMs: 1500, note: 'U3 committed' },
      { at: { x: 1.0, y: 0.88 }, dwellMs: 1500, note: 'U2 committed' },
    ],
  },
  {
    id: 'coverage-gap',
    label: 'Coverage gap',
    description: 'Leaves the camera field of view and returns: track coast, loss and re-acquisition.',
    waypoints: [
      { at: { x: 1.6, y: 1.6 }, dwellMs: 1200, note: 'centre' },
      { at: { x: 0.35, y: 3.3 }, dwellMs: 2500, note: 'out of view (doorway)' },
      { at: { x: 1.1, y: 1.0 }, dwellMs: 2000, note: 'back at U2' },
    ],
  },
  { id: 'wander', label: 'Wander', description: 'Random walkable targets with short pauses.', wander: true },
]
