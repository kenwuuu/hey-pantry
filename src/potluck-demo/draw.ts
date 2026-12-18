import { BRIGHT, DISH_TURN_MS } from './script'

export function drawDish(ctx: CanvasRenderingContext2D, image: HTMLImageElement, level: number, now: number) {
  if (!image.complete || !image.naturalWidth) return
  const { width, height } = ctx.canvas
  // Plates are round, so fitting the width and height keeps them whole as they turn.
  const scale = Math.min(width, height) * 0.94 / Math.max(image.naturalWidth, image.naturalHeight)
  ctx.save()
  ctx.globalAlpha = level
  ctx.translate(width / 2, height / 2)
  ctx.rotate(now / DISH_TURN_MS * Math.PI * 2)
  ctx.scale(scale, scale)
  ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2)
  ctx.restore()
}

/** The bright background with the theme's grid, filling the canvas or (with `source-in`) what is already drawn on it. */
export function drawPaper(ctx: CanvasRenderingContext2D, operation: 'source-over' | 'source-in' = 'source-over') {
  const { width, height } = ctx.canvas
  ctx.save()
  ctx.globalCompositeOperation = operation
  ctx.fillStyle = BRIGHT.paper
  ctx.fillRect(0, 0, width, height)
  ctx.globalCompositeOperation = 'source-atop'
  ctx.strokeStyle = BRIGHT.grid
  ctx.lineWidth = 2
  ctx.beginPath()
  for (let i = 1; i < 6; i++) {
    ctx.moveTo(width * i / 6, 0)
    ctx.lineTo(width * i / 6, height)
    ctx.moveTo(0, height * i / 6)
    ctx.lineTo(width, height * i / 6)
  }
  ctx.stroke()
  ctx.restore()
}

/** Blend a light-on-black drawing towards a dark colour, in place, so it shows on the bright background. */
export function ink(ctx: CanvasRenderingContext2D, color: string, amount: number) {
  const { width, height } = ctx.canvas
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = 'source-atop'
  ctx.globalAlpha = amount
  ctx.fillStyle = color
  ctx.fillRect(0, 0, width, height)
  ctx.restore()
}
