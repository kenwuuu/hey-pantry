import { useApp, type Units } from '../../state/store'

/**
 * Length display for real-world entry. The config is always metres; fields
 * show centimetres (metric) or inches (imperial), and read-outs use m/cm or
 * feet-and-inches to the nearest ⅛″.
 */
export interface LenUnits {
  units: Units
  /** Unit of the input fields. */
  unit: 'cm' | 'in'
  step: number
  toField: (m: number) => number
  fromField: (v: number) => number
  fmt: (m: number) => string
}

const FRAC = ['', '⅛', '¼', '⅜', '½', '⅝', '¾', '⅞']

export function fmtImperial(m: number): string {
  const sign = m < 0 ? '−' : ''
  const eighths = Math.round((Math.abs(m) / 0.0254) * 8)
  const inches = Math.floor(eighths / 8)
  const frac = FRAC[eighths % 8]
  if (inches >= 24) {
    const ft = Math.floor(inches / 12)
    const rest = inches % 12
    return `${sign}${ft}′ ${rest}${frac}″`
  }
  return `${sign}${inches === 0 && frac ? '' : inches}${frac}″`
}

export function fmtMetric(m: number): string {
  const a = Math.abs(m)
  if (a >= 1) return `${m.toFixed(2)} m`
  const cm = m * 100
  return `${Number.isInteger(+cm.toFixed(1)) ? cm.toFixed(0) : cm.toFixed(1)} cm`
}

const IMPERIAL: LenUnits = { units: 'imperial', unit: 'in', step: 0.125, toField: (m) => +(m / 0.0254).toFixed(3), fromField: (v) => v * 0.0254, fmt: fmtImperial }
const METRIC: LenUnits = { units: 'metric', unit: 'cm', step: 0.5, toField: (m) => +(m * 100).toFixed(2), fromField: (v) => v / 100, fmt: fmtMetric }

/** Stable objects, so `fmt` can be a memo dependency. */
export const lenUnits = (units: Units): LenUnits => (units === 'imperial' ? IMPERIAL : METRIC)

export function useLen(): LenUnits {
  return lenUnits(useApp((s) => s.units))
}
