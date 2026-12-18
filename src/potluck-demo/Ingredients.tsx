import { useEffect, useLayoutEffect, useRef } from 'react'
import type { Mat3 } from '../contracts/geometry'
import type { KitchenConfig } from '../contracts/kitchen'
import { rasterQuadHomography } from '../spatial/homography'
import { rasterMappingFor } from '../spatial/rasterMapping'
import { surfaceFace } from '../spatial/surfaces'
import type { Layout } from './layout'
import { levelsAt, usePotluck } from './performance'
import { BRIGHT, FONTS } from './script'

/** Doors are laid out at real scale, so one font size is the same physical size on every cabinet. */
const PX_PER_M = 1000
const MAX_FONT_PX = 80
const MIN_FONT_PX = 20

/** CSS transform that places a w × h element exactly onto a door's mapped corners. */
const doorTransform = (H: Mat3, w: number, h: number) => `matrix3d(${[
  H[0] / w, H[3] / w, 0, H[6] / w,
  H[1] / h, H[4] / h, 0, H[7] / h,
  0, 0, 1, 0,
  H[2], H[5], 0, H[8],
].join()})`

/** Ingredient names as plain HTML. Inline styles only: the projector popup has no stylesheet. */
export function Ingredients({ config, shelves }: { config: KitchenConfig; shelves: Layout['shelves'] }) {
  const root = useRef<HTMLDivElement>(null)
  const font = FONTS[usePotluck((s) => s.font)]
  const bright = usePotluck((s) => s.bright)
  const { width, height } = config.projector.resolution

  // Scale the raster to the view, centred like the canvas beside it.
  useLayoutEffect(() => {
    const el = root.current
    const parent = el?.parentElement
    if (!el || !parent) return
    const fit = () => {
      const scale = Math.min(parent.clientWidth / width, parent.clientHeight / height)
      el.style.transform = `translate(-50%, -50%) scale(${scale})`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [height, width])

  // One size for every cabinet: the largest at which no door overflows.
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const doors = [...el.querySelectorAll<HTMLElement>('[data-door]')]
    const fits = () => doors.every((d) => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight)
    let size = MAX_FONT_PX
    do el.style.fontSize = `${size}px`
    while (!fits() && --size >= MIN_FONT_PX)
  }, [config, font, shelves])

  useEffect(() => {
    const el = root.current
    const view = el?.ownerDocument.defaultView
    if (!el || !view) return
    const doors = [...el.children] as HTMLElement[]
    let raf = 0
    const loop = () => {
      const { shelves: level } = levelsAt(usePotluck.getState(), performance.now())
      doors.forEach((door, i) => {
        // Light the cabinets one after another over the course of the fade.
        door.style.setProperty('--level', String(Math.min(1, Math.max(0, level * 2 - i / doors.length))))
      })
      raf = view.requestAnimationFrame(loop)
    }
    loop()
    return () => view.cancelAnimationFrame(raf)
  }, [config, shelves])

  return (
    <div ref={root} aria-hidden="true" style={{
      position: 'absolute', left: '50%', top: '50%', width, height, zIndex: 3, pointerEvents: 'none',
      color: bright ? BRIGHT.text : '#fff6e0', fontFamily: font.family, fontWeight: font.weight, lineHeight: 1.05, textAlign: 'center',
    }}>
      {shelves.map(({ cabinetId, shelves: rows }) => {
        const face = surfaceFace(config.cabinets.find((c) => c.id === cabinetId)!, config)
        const corners = rasterMappingFor(config, cabinetId)?.corners
        const H = corners && rasterQuadHomography(corners)
        const w = face.contentWidth * PX_PER_M
        const h = face.contentHeight * PX_PER_M
        return (
          <div key={cabinetId} style={{
            position: 'absolute', left: 0, top: 0, width: w, height: h, opacity: 'var(--level, 0)',
            transformOrigin: '0 0', transform: H ? doorTransform(H, w, h) : 'scale(0)',
          }}>
            <div data-door={cabinetId} style={{ position: 'absolute', inset: '5% 6% 8%', display: 'flex', flexDirection: 'column' }}>
              {rows.map((items) => (
                <div key={items.join()} style={{ flex: '1 0 auto', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
                  {items.map((item) => (
                    <div key={item} style={{ marginTop: '0.3em', textWrap: 'balance' }}>{item}</div>
                  ))}
                  <div style={{
                    height: 6, marginTop: '0.25em', borderRadius: 3, background: bright ? BRIGHT.shelf : '#ffc24d', boxShadow: bright ? 'none' : '0 0 14px #ffc24d99',
                    transformOrigin: 'left', transform: 'scaleX(var(--level, 0))',
                  }} />
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
