import { RECIPE_ACCENTS, type ProjectionStyle } from '../../config/projectionStyle'
import type { Recipe, RecipeIngredient } from '../../contracts/recipe'
import type { TestPattern } from '../../contracts/telemetry'

export interface LocateCue {
  item: string
  cabinetId: string
  shelf: number
  /** Signed metres along this surface's width axis toward the target cabinet; 0 when it is this surface. */
  offsetM: number
}

export interface ContentSpec {
  recipe: Recipe
  stepIndex: number
  /** Whole-recipe ingredient list while gathering (before step one); null while cooking. */
  gather: RecipeIngredient[] | null
  repeatId?: number
  surfaceLabel: string
  /** Physical size of the content rectangle, metres. */
  widthM: number
  heightM: number
  pattern: TestPattern
  locate: LocateCue | null
  /** item name → "U3·2" style location, for ingredient tags. */
  locations: Record<string, string>
  style: ProjectionStyle
}

const mono = (px: number, weight = 500) => `${weight} ${px}px "IBM Plex Mono", ui-monospace, Menlo, monospace`
const sans = (px: number, weight = 500) => `${weight} ${px}px "Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif`

const FG = '#f1f5f9'
const DIM = '#7b8794'

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(' ')
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (ctx.measureText(next).width > maxW && cur) {
      lines.push(cur)
      cur = w
    } else cur = next
  }
  if (cur) lines.push(cur)
  return lines
}

/**
 * Draws content in door-rectified space before the pre-warp.
 * Black represents the parts of the raster with no projected content.
 */
export function drawProjectionContent(ctx: CanvasRenderingContext2D, W: number, H: number, s: ContentSpec) {
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, W, H)
  const pxPerM = W / s.widthM

  if (s.pattern !== 'none') {
    drawPattern(ctx, W, H, pxPerM, s.pattern)
    ctx.restore()
    return
  }

  if (s.gather) {
    drawGatherList(ctx, W, H, s)
    ctx.restore()
    return
  }

  const pad = W * 0.07
  const step = s.recipe.steps[s.stepIndex]
  const n = s.recipe.steps.length
  const instructionFont = s.style.font === 'mono' ? mono : sans
  const accent = RECIPE_ACCENTS[s.style.accent]
  const timer = s.style.showTimer ? step?.durationS : undefined

  // header: recipe + step counter + progress ticks
  const hSize = Math.max(10, W * 0.04)
  ctx.font = mono(hSize, 600)
  ctx.fillStyle = accent
  ctx.textBaseline = 'top'
  const stepLabel = `STEP ${s.stepIndex + 1}/${n}`
  ctx.fillText(stepLabel, pad, pad)
  ctx.fillStyle = DIM
  ctx.textAlign = 'right'
  ctx.fillText(s.recipe.title.toUpperCase(), W - pad, pad, W - 3 * pad - ctx.measureText(stepLabel).width)
  ctx.textAlign = 'left'
  const tickY = pad + hSize * 1.6
  const tickW = (W - pad * 2 - (n - 1) * 4) / n
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = i < s.stepIndex ? `${accent}88` : i === s.stepIndex ? accent : '#ffffff22'
    ctx.fillRect(pad + i * (tickW + 4), tickY, tickW, Math.max(2, W * 0.006))
  }

  // instruction
  const maxWidth = W - pad * 2
  const timerY = H - pad - W * 0.05
  const overlayHeight = W * 0.2
  const copyBottom = Math.min(timer ? timerY - W * 0.025 : H - pad, s.locate ? H - overlayHeight - pad : H - pad)
  let bodySize = Math.max(12, W * 0.072) * s.style.textScale
  ctx.font = instructionFont(bodySize, 600)
  let lines = wrap(ctx, step?.instruction ?? '', maxWidth)
  while (tickY + bodySize * (0.9 + lines.length * 1.22) > copyBottom && bodySize > 8) {
    bodySize = Math.max(8, bodySize * 0.9)
    ctx.font = instructionFont(bodySize, 600)
    lines = wrap(ctx, step?.instruction ?? '', maxWidth)
  }
  ctx.fillStyle = FG
  let y = tickY + bodySize * 0.9
  for (const line of lines) {
    if (y + bodySize > copyBottom) break
    ctx.fillText(line, pad, y, maxWidth)
    y += bodySize * 1.22
  }

  // ingredients with storage location tags
  y += bodySize * 0.4
  const ingSize = Math.max(9, W * 0.042)
  ctx.font = mono(ingSize, 500)
  const ingredients = s.style.showIngredients ? step?.ingredients ?? [] : []
  for (const ing of ingredients) {
    if (y + ingSize > copyBottom) break
    ctx.fillStyle = FG
    const amtW = ctx.measureText('000000000 ').width
    ctx.fillText(ing.amount, pad, y, amtW - ingSize)
    ctx.fillStyle = DIM
    const loc = s.locations[ing.name.toLowerCase()]
    const locW = loc ? ctx.measureText(loc).width + ingSize : 0
    ctx.fillText(ing.name, pad + amtW, y, maxWidth - amtW - locW)
    if (loc) {
      ctx.fillStyle = accent
      ctx.textAlign = 'right'
      ctx.fillText(loc, W - pad, y)
      ctx.textAlign = 'left'
    }
    y += ingSize * 1.45
  }

  // duration cue
  if (timer && !s.locate) {
    ctx.font = mono(Math.max(10, W * 0.05), 600)
    ctx.fillStyle = accent
    const mm = Math.floor(timer / 60)
    const ss = (timer % 60).toString().padStart(2, '0')
    ctx.fillText(`◷ ${mm}:${ss}`, pad, timerY)
  }

  // locate cue overlay
  if (s.locate) {
    const bh = overlayHeight
    ctx.fillStyle = '#000000e6'
    ctx.fillRect(0, H - bh - pad * 0.5, W, bh + pad * 0.5)
    ctx.strokeStyle = accent
    ctx.lineWidth = Math.max(1, W * 0.006)
    ctx.strokeRect(pad * 0.5, H - bh - pad * 0.25, W - pad, bh)
    ctx.font = sans(Math.max(11, W * 0.055), 600)
    ctx.fillStyle = FG
    ctx.fillText(s.locate.item, pad, H - bh)
    ctx.font = mono(Math.max(9, W * 0.042), 500)
    ctx.fillStyle = accent
    const here = s.locate.offsetM === 0
    const where = here
      ? `HERE · shelf ${s.locate.shelf + 1}`
      : `${s.locate.cabinetId} · shelf ${s.locate.shelf + 1} · ${Math.abs(s.locate.offsetM).toFixed(1)} m ${s.locate.offsetM > 0 ? '→' : '←'}`
    ctx.fillText(where, pad, H - bh + W * 0.075)
  }

  // surface tag, bottom right
  ctx.font = mono(Math.max(8, W * 0.028), 500)
  ctx.fillStyle = '#ffffff40'
  ctx.textAlign = 'right'
  ctx.fillText(s.surfaceLabel, W - pad, H - pad * 0.6)
  ctx.restore()
}

/**
 * Gathering: every ingredient of the recipe in one list, with where it is
 * stored, so it can be collected before step one. Two columns when one
 * column would make the text too small.
 */
function drawGatherList(ctx: CanvasRenderingContext2D, W: number, H: number, s: ContentSpec) {
  const pad = W * 0.07
  const accent = RECIPE_ACCENTS[s.style.accent]
  const items = s.gather ?? []

  const hSize = Math.max(10, W * 0.04)
  ctx.font = mono(hSize, 600)
  ctx.fillStyle = accent
  ctx.textBaseline = 'top'
  const label = `GATHER · ${items.length} INGREDIENTS`
  ctx.fillText(label, pad, pad)
  ctx.fillStyle = DIM
  ctx.textAlign = 'right'
  ctx.fillText(s.recipe.title.toUpperCase(), W - pad, pad, W - 3 * pad - ctx.measureText(label).width)
  ctx.textAlign = 'left'
  const top = pad + hSize * 1.6
  ctx.fillStyle = accent
  ctx.fillRect(pad, top, W - pad * 2, Math.max(2, W * 0.006))

  const listTop = top + hSize * 0.9
  const bottom = H - pad
  const rowGap = 1.45
  const fit = (cols: number) => Math.min(W * 0.05 * s.style.textScale, (bottom - listTop) / (Math.ceil(items.length / cols) * rowGap))
  const minReadable = W * 0.032
  const cols = items.length > 1 && fit(1) < minReadable ? 2 : 1
  const size = Math.max(8, fit(cols))
  const colGap = pad * 0.6
  const colW = (W - pad * 2 - colGap * (cols - 1)) / cols
  const perCol = Math.ceil(items.length / cols)

  items.forEach((ing, i) => {
    const x = pad + Math.floor(i / perCol) * (colW + colGap)
    const y = listTop + (i % perCol) * size * rowGap
    const loc = s.locations[ing.name.toLowerCase()]
    ctx.font = mono(size * 0.8, 600)
    const locW = loc ? Math.min(colW * 0.48, ctx.measureText(loc).width + size * 0.6) : 0
    if (loc) {
      ctx.fillStyle = accent
      ctx.textAlign = 'right'
      ctx.fillText(loc, x + colW, y + size * 0.12, locW - size * 0.3)
      ctx.textAlign = 'left'
    }
    ctx.font = sans(size, 600)
    ctx.fillStyle = FG
    const nameW = Math.min(ctx.measureText(ing.name).width, colW - locW)
    ctx.fillText(ing.name, x, y, colW - locW)
    if (ing.amount && nameW + size < colW - locW) {
      ctx.font = mono(size * 0.8, 500)
      ctx.fillStyle = DIM
      ctx.fillText(ing.amount, x + nameW + size * 0.5, y + size * 0.12, colW - locW - nameW - size * 0.5)
    }
  })

  ctx.font = mono(Math.max(8, W * 0.028), 500)
  ctx.fillStyle = '#ffffff40'
  ctx.textAlign = 'right'
  ctx.fillText(s.surfaceLabel, W - pad, H - pad * 0.6)
}

function drawPattern(ctx: CanvasRenderingContext2D, W: number, H: number, pxPerM: number, p: TestPattern) {
  ctx.lineWidth = 1
  if (p === 'grid') {
    // physical 5 cm grid, 10 cm majors, so the projected pattern can be checked with a tape
    const minor = pxPerM * 0.05
    for (let x = 0, i = 0; x <= W + 0.5; x += minor, i++) {
      ctx.strokeStyle = i % 2 === 0 ? '#ffffffcc' : '#ffffff44'
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, H)
      ctx.stroke()
    }
    for (let y = 0, i = 0; y <= H + 0.5; y += minor, i++) {
      ctx.strokeStyle = i % 2 === 0 ? '#ffffffcc' : '#ffffff44'
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(W, y)
      ctx.stroke()
    }
    ctx.fillStyle = '#ffffffcc'
    ctx.font = `500 ${Math.max(9, W * 0.03)}px "IBM Plex Mono", ui-monospace, monospace`
    ctx.fillText('5 cm', 4, 4 + W * 0.03)
  } else if (p === 'checker') {
    const sq = pxPerM * 0.05
    for (let y = 0, r = 0; y < H; y += sq, r++) for (let x = 0, c = 0; x < W; x += sq, c++) if ((r + c) % 2 === 0) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(x, y, sq, sq)
    }
  } else if (p === 'crosshair') {
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = Math.max(1, W * 0.004)
    ctx.strokeRect(1, 1, W - 2, H - 2)
    ctx.beginPath()
    ctx.moveTo(W / 2, 0)
    ctx.lineTo(W / 2, H)
    ctx.moveTo(0, H / 2)
    ctx.lineTo(W, H / 2)
    ctx.moveTo(0, 0)
    ctx.lineTo(W, H)
    ctx.moveTo(W, 0)
    ctx.lineTo(0, H)
    ctx.stroke()
    for (const r of [0.05, 0.1, 0.2]) {
      ctx.beginPath()
      ctx.arc(W / 2, H / 2, r * pxPerM, 0, Math.PI * 2)
      ctx.stroke()
    }
  } else if (p === 'colorbars') {
    const bars = ['#ffffff', '#ffff00', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#0000ff', '#000000']
    const bw = W / bars.length
    bars.forEach((c, i) => {
      ctx.fillStyle = c
      ctx.fillRect(i * bw, 0, bw + 1, H * 0.75)
    })
    for (let i = 0; i < 11; i++) {
      const g = Math.round((i / 10) * 255)
      ctx.fillStyle = `rgb(${g},${g},${g})`
      ctx.fillRect((i * W) / 11, H * 0.75, W / 11 + 1, H * 0.25)
    }
  } else if (p === 'focus') {
    // Siemens star: resolving power shows as the blur radius at the centre
    const cx = W / 2
    const cy = H / 2
    const R = Math.min(W, H) * 0.45
    const spokes = 36
    ctx.fillStyle = '#fff'
    for (let i = 0; i < spokes; i++) {
      const a0 = (i / spokes) * Math.PI * 2
      const a1 = ((i + 0.5) / spokes) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.arc(cx, cy, R, a0, a1)
      ctx.closePath()
      ctx.fill()
    }
  }
}
