import type { Provenance } from '../../contracts/provenance'

/** Canvas / three.js colours. Keep in sync with index.css @theme. */
export const C = {
  bg: '#08111b',
  panel: '#0c1622',
  line: '#1f3044',
  lineStrong: '#2e4560',
  fg: '#f1f5fa',
  dim: '#b4c2d2',
  mute: '#7489a1',
  cyan: '#56c1ff',
  teal: '#34e0c4',
  amber: '#fbbf24',
  rose: '#fb7185',
  violet: '#c4b5fd',
  slate: '#9fb0c3',
}

export const PROV_COLOR: Record<Provenance, string> = {
  SIM: C.violet,
  MEAS: C.cyan,
  EST: C.teal,
  DER: C.fg,
  CFG: C.slate,
}

/** Distinct, restrained hues per projectable surface (for zones and traces). */
const SURFACE_PALETTE = ['#56c1ff', '#34e0c4', '#a78bfa', '#a3e635', '#f472b6', '#fbbf24', '#fb923c', '#5eead4', '#93c5fd']

export function surfaceColor(index: number): string {
  return index < 0 ? C.mute : SURFACE_PALETTE[index % SURFACE_PALETTE.length]
}

export const fmt = {
  m: (x: number | null | undefined, d = 3) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(d)),
  n: (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(d)),
  i: (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : Math.round(x).toString()),
  pct: (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : `${Math.round(x * 100)}%`),
  /** Provider clock (ms) as mm:ss.mmm */
  clock: (t: number) => {
    const s = Math.max(0, t) / 1000
    const m = Math.floor(s / 60)
    return `${m.toString().padStart(2, '0')}:${(s % 60).toFixed(3).padStart(6, '0')}`
  },
  wall: (ms: number) => new Date(ms).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
}
