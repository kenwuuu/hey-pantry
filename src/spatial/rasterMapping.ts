import type { Pixel, Quad } from '../contracts/geometry'
import type { KitchenConfig, ProjectorSpec, RasterMapping } from '../contracts/kitchen'
import { clamp } from './vec'

type Resolution = ProjectorSpec['resolution']

export function sameRasterResolution(a: Resolution, b: Resolution): boolean {
  return a.width === b.width && a.height === b.height
}

/** A bounded, clockwise, strictly convex quad. Crossing or collapsing corners would fold the image. */
export function isRasterQuad(corners: unknown, { width, height }: Resolution): corners is Quad<Pixel> {
  if (!Array.isArray(corners) || corners.length !== 4 || !corners.every((p) => p &&
    Number.isFinite(p.u) && Number.isFinite(p.v) && p.u >= 0 && p.v >= 0 && p.u <= width && p.v <= height)) return false

  return corners.every((a, i) => {
    const b = corners[(i + 1) % 4]
    const c = corners[(i + 2) % 4]
    return (b.u - a.u) * (c.v - b.v) - (b.v - a.v) * (c.u - b.u) > 4
  })
}

export function initialRasterQuad({ width, height }: Resolution, aspect: number): Quad<Pixel> {
  const halfW = Math.min(width * 0.22, height * 0.22 * aspect)
  const halfH = halfW / aspect
  const u0 = Math.round(width / 2 - halfW)
  const u1 = Math.round(width / 2 + halfW)
  const v0 = Math.round(height / 2 - halfH)
  const v1 = Math.round(height / 2 + halfH)
  return [{ u: u0, v: v0 }, { u: u1, v: v0 }, { u: u1, v: v1 }, { u: u0, v: v1 }]
}

export function translateRasterQuad(corners: Quad<Pixel>, { u, v }: Pixel, { width, height }: Resolution): Quad<Pixel> {
  const us = corners.map((p) => p.u)
  const vs = corners.map((p) => p.v)
  const du = clamp(Math.round(u), -Math.min(...us), width - Math.max(...us))
  const dv = clamp(Math.round(v), -Math.min(...vs), height - Math.max(...vs))
  return corners.map((p) => ({ u: p.u + du, v: p.v + dv })) as Quad<Pixel>
}

export function rasterMappingFor(cfg: KitchenConfig, surfaceId: string | null): RasterMapping | undefined {
  return cfg.rasterMappings?.find((mapping) => mapping.surfaceId === surfaceId &&
    sameRasterResolution(mapping.resolution, cfg.projector.resolution))
}

export function normaliseRasterMappings(raw: unknown, cabinetIds: Set<string>): RasterMapping[] {
  if (!Array.isArray(raw)) return []
  const mappings = new Map<string, RasterMapping>()
  for (const entry of raw) {
    if (!entry || !cabinetIds.has(entry.surfaceId)) continue
    const { surfaceId, resolution, corners } = entry as RasterMapping
    if (!resolution || !Number.isSafeInteger(resolution.width) || !Number.isSafeInteger(resolution.height) ||
      resolution.width <= 0 || resolution.height <= 0 || !isRasterQuad(corners, resolution)) continue
    mappings.set(JSON.stringify([surfaceId, resolution.width, resolution.height]), { surfaceId, resolution, corners })
  }
  return [...mappings.values()]
}
