export type EventKind =
  | 'coord' // periodic operator coordinate fixes
  | 'transition' // projection surface changes
  | 'command' // voice commands and their results
  | 'tracking' // track acquired / lost
  | 'calibration' // geometry or mapping changes
  | 'system' // link state changes, provider lifecycle
  | 'error'

export type EventLevel = 'debug' | 'info' | 'warn' | 'error'

export interface SystemEvent {
  id: string
  /** Provider clock, ms. */
  t: number
  wallMs: number
  kind: EventKind
  level: EventLevel
  /** Subsystem that raised it, e.g. "selector", "cv.tracker", "hue". */
  source: string
  message: string
  /** Structured payload, rendered as key=value in the log. */
  data?: Record<string, string | number | boolean | null>
}
