import { useEffect, useRef } from 'react'
import { HISTORY_CAPACITY, history, type HistoryColumn } from '../../state/history'
import { C } from './theme'

export interface SeriesSpec {
  col: HistoryColumn
  color: string
  label: string
  style?: 'line' | 'dots' | 'dashed'
  /** Fill the area under the line with a fade. */
  fill?: boolean
  width?: number
}

export interface TimeSeriesProps {
  series: SeriesSpec[]
  windowMs?: number
  /** Fixed range, or 'auto' with an optional minimum span. */
  range?: [number, number] | 'auto'
  minSpan?: number
  unit?: string
  title?: string
  /** Horizontal reference lines (e.g. thresholds). */
  refs?: { value: number; color: string; label?: string }[]
  /** Draws the active-surface timeline strip under the plot. */
  surfaceStrip?: { colors: (idx: number) => string }
  decimals?: number
  className?: string
}

/**
 * Canvas time-series bound to the telemetry history ring buffer. Redraws on
 * animation frames only when new samples arrived or the size changed.
 */
export function TimeSeries({ series, windowMs = 30000, range = 'auto', minSpan = 1, unit = '', title, refs = [], surfaceStrip, decimals = 1, className = '' }: TimeSeriesProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  const props = useRef({ series, windowMs, range, minSpan, unit, title, refs, surfaceStrip, decimals })
  props.current = { series, windowMs, range, minSpan, unit, title, refs, surfaceStrip, decimals }

  useEffect(() => {
    const canvas = ref.current!
    let raf = 0
    let lastVersion = -1
    let w = 0
    let h = 0
    const ro = new ResizeObserver(() => {
      const r = canvas.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      w = r.width
      h = r.height
      canvas.width = Math.max(1, Math.round(w * dpr))
      canvas.height = Math.max(1, Math.round(h * dpr))
      lastVersion = -1
    })
    ro.observe(canvas)
    const draw = () => {
      raf = requestAnimationFrame(draw)
      if (history.version === lastVersion || !w) return
      lastVersion = history.version
      const p = props.current
      const ctx = canvas.getContext('2d')!
      const dpr = window.devicePixelRatio || 1
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const padL = 38
      const padR = 6
      const padT = p.title ? 13 : 4
      const stripH = p.surfaceStrip ? 5 : 0
      const padB = 15 + stripH
      const pw = w - padL - padR
      const ph = h - padT - padB
      if (pw <= 0 || ph <= 0) return
      const tEnd = history.latestT()
      const t0 = tEnd - p.windowMs

      let lo = Infinity
      let hi = -Infinity
      if (p.range === 'auto') {
        history.forEach(p.windowMs, (i) => {
          for (const s of p.series) {
            const v = history.cols[s.col][i]
            if (Number.isFinite(v)) {
              lo = Math.min(lo, v)
              hi = Math.max(hi, v)
            }
          }
        })
        if (!Number.isFinite(lo)) {
          lo = 0
          hi = 1
        }
        const span = Math.max(p.minSpan, hi - lo)
        const mid = (hi + lo) / 2
        lo = mid - span * 0.6
        hi = mid + span * 0.6
      } else [lo, hi] = p.range
      const X = (t: number) => padL + ((t - t0) / p.windowMs) * pw
      const Y = (v: number) => padT + ph - ((v - lo) / (hi - lo)) * ph

      // grid
      ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace'
      ctx.textBaseline = 'middle'
      ctx.strokeStyle = C.line
      ctx.fillStyle = C.mute
      ctx.lineWidth = 1
      for (let k = 0; k <= 4; k++) {
        const v = lo + ((hi - lo) * k) / 4
        const y = Math.round(Y(v)) + 0.5
        ctx.beginPath()
        ctx.moveTo(padL, y)
        ctx.lineTo(padL + pw, y)
        ctx.stroke()
        ctx.textAlign = 'right'
        ctx.fillText(v.toFixed(p.decimals), padL - 4, y)
      }
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      const pxPerMs = pw / Math.max(1, tEnd - t0)
      const step = [5000, 10000, 15000, 30000, 60000].find((st) => st * pxPerMs >= 42) ?? 60000
      for (let s = Math.ceil(t0 / step) * step; s <= tEnd; s += step) {
        const x = Math.round(X(s)) + 0.5
        ctx.strokeStyle = C.line
        ctx.beginPath()
        ctx.moveTo(x, padT)
        ctx.lineTo(x, padT + ph)
        ctx.stroke()
        ctx.fillStyle = C.mute
        ctx.fillText(`${((s - tEnd) / 1000).toFixed(0)}s`, x, padT + ph + stripH + 2)
      }
      for (const r of p.refs) {
        if (r.value < lo || r.value > hi) continue
        ctx.strokeStyle = r.color
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(padL, Y(r.value))
        ctx.lineTo(padL + pw, Y(r.value))
        ctx.stroke()
        ctx.setLineDash([])
        if (r.label) {
          ctx.fillStyle = r.color
          ctx.textAlign = 'right'
          ctx.textBaseline = 'bottom'
          ctx.fillText(r.label, padL + pw - 2, Y(r.value) - 1)
        }
      }

      // series
      ctx.save()
      ctx.beginPath()
      ctx.rect(padL, padT, pw, ph)
      ctx.clip()
      for (const s of p.series) {
        const col = history.cols[s.col]
        ctx.strokeStyle = s.color
        ctx.fillStyle = s.color
        ctx.lineWidth = s.width ?? 1.25
        ctx.setLineDash(s.style === 'dashed' ? [4, 3] : [])
        if (s.style === 'dots') {
          let k = 0
          history.forEach(p.windowMs, (i, t) => {
            const v = col[i]
            if (Number.isFinite(v) && k++ % 2 === 0) ctx.fillRect(X(t) - 0.75, Y(v) - 0.75, 1.5, 1.5)
          })
        } else {
          if (s.fill) {
            const g = ctx.createLinearGradient(0, padT, 0, padT + ph)
            g.addColorStop(0, s.color + '40')
            g.addColorStop(1, s.color + '00')
            ctx.fillStyle = g
            let run: [number, number][] = []
            const flushFill = () => {
              if (run.length > 1) {
                ctx.beginPath()
                ctx.moveTo(run[0][0], padT + ph)
                for (const [x, y] of run) ctx.lineTo(x, y)
                ctx.lineTo(run[run.length - 1][0], padT + ph)
                ctx.closePath()
                ctx.fill()
              }
              run = []
            }
            history.forEach(p.windowMs, (i, t) => {
              const v = col[i]
              if (!Number.isFinite(v)) flushFill()
              else run.push([X(t), Y(v)])
            })
            flushFill()
          }
          ctx.beginPath()
          let pen = false
          history.forEach(p.windowMs, (i, t) => {
            const v = col[i]
            if (!Number.isFinite(v)) {
              pen = false
              return
            }
            if (pen) ctx.lineTo(X(t), Y(v))
            else ctx.moveTo(X(t), Y(v))
            pen = true
          })
          ctx.stroke()
        }
      }
      ctx.restore()
      ctx.setLineDash([])

      // active surface strip
      if (p.surfaceStrip) {
        const y = padT + ph + 1
        let prevIdx = -2
        let startX = padL
        const flush = (endX: number) => {
          if (prevIdx >= 0) {
            ctx.fillStyle = p.surfaceStrip!.colors(prevIdx)
            ctx.fillRect(startX, y, Math.max(1, endX - startX), stripH - 1)
          }
        }
        history.forEach(p.windowMs, (i, t) => {
          const idx = history.surface[i]
          if (idx !== prevIdx) {
            flush(X(t))
            prevIdx = idx
            startX = X(t)
          }
        })
        flush(padL + pw)
      }

      // title + legend + latest values
      if (p.title) {
        ctx.textBaseline = 'top'
        ctx.textAlign = 'left'
        ctx.fillStyle = C.dim
        ctx.fillText(p.title, padL, 1)
        let x = padL + ctx.measureText(p.title).width + 10
        const newest = (history.head - 1 + HISTORY_CAPACITY) % HISTORY_CAPACITY
        for (const s of p.series) {
          const v = history.size ? history.cols[s.col][newest] : NaN
          const txt = `${s.label} ${Number.isFinite(v) ? v.toFixed(p.decimals + 1) : '—'}${p.unit}`
          ctx.fillStyle = s.color
          ctx.fillRect(x, 5, 6, 2)
          ctx.fillStyle = C.dim
          ctx.fillText(txt, x + 9, 1)
          x += ctx.measureText(txt).width + 20
        }
      }
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  return <canvas ref={ref} className={`block h-full w-full ${className}`} />
}
