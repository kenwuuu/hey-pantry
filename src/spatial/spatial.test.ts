import { describe, expect, it } from 'vitest'
import { createDefaultKitchen, normaliseConfig } from '../config/defaultKitchen'
import { fmtImperial, fmtMetric } from '../ui/common/units'
import { checkSpec, surfaceOptics } from './specCheck'
import { buildCameraModel, floorToImageHomography, inFrame, projectFloor, projectPoint } from './camera'
import { applyHomography, estimateHomography, invert3, rasterQuadHomography, reprojectionRms } from './homography'
import { aimAngles, aimImageCenter, frustumRay, projectorCoverage, projectorPose, solveProjection } from './projector'
import { footprintEdges, segmentHitsPrism } from './footprint'
import { computeProximity } from './proximity'
import { overlappingCabinets, placeCabinet, placeDevice } from './layout'
import { bestCandidate, comfortPenalty, withoutVisibilityRules } from './proximity'
import { taskSurfaceIds } from '../inventory/taskSurfaces'
import { fullWallBand, wallCentreRange, wallReach, wallWindowCorners, wallWindowRasterQuad, wallWindowSize, wallWindowTarget } from './wallSurface'
import { DEMO_RECIPE, recipeIngredients } from '../config/recipe'
import { seedInventory } from '../config/seedInventory'
import type { InventoryItem } from '../contracts/inventory'
import { initialSelection, stepSelection } from './selection'
import { initialRasterQuad, isRasterQuad, rasterMappingFor, translateRasterQuad } from './rasterMapping'
import { cabinetBox, cabinetFootprint, cabinetFront, constrainToWalkable, cornerBoxDepth, cornerCabinet, projectableSurfaces, surfaceFace } from './surfaces'
import { dot3, norm3, sub3, v2, v3 } from './vec'

const cfg = createDefaultKitchen()
cfg.projector.mountMode = 'motorized'
const cam = buildCameraModel(cfg.camera)
const faces = projectableSurfaces(cfg)

describe('camera model', () => {
  it('projects the target to the principal point', () => {
    const p = projectPoint(cam, cfg.camera.target)!
    expect(p.u).toBeCloseTo(cam.cx, 6)
    expect(p.v).toBeCloseTo(cam.cy, 6)
  })
  it('keeps image orientation: higher points appear higher, +X appears to the right from this pose', () => {
    const a = projectPoint(cam, v3(1.7, 1.05, 0.35))!
    const up = projectPoint(cam, v3(1.7, 1.05, 1.35))!
    expect(up.v).toBeLessThan(a.v)
    // camera sits at the far right corner looking toward the back-left; a point toward
    // the back wall from the target lies to the camera's right
    const towardBack = projectPoint(cam, v3(1.7, 0.4, 0.35))!
    expect(towardBack.u).toBeGreaterThan(a.u)
  })
  it('sees the walkable floor in front of every projectable surface', () => {
    for (const f of faces) {
      const stand = constrainToWalkable(v2(f.center.x + f.normal.x * 0.9, f.center.y + f.normal.y * 0.9), cfg)
      const px = projectFloor(cam, stand)
      expect(px && inFrame(cam, px), `floor in front of ${f.id}`).toBeTruthy()
    }
  })
})

describe('homography', () => {
  it('recovers the analytic floor homography from markers', () => {
    const H = estimateHomography(
      cfg.floorCalibration.map((c) => ({ x: c.image.u, y: c.image.v })),
      cfg.floorCalibration.map((c) => c.floor),
    )!
    const truth = invert3(floorToImageHomography(cam))!
    const px = projectFloor(cam, v2(2.2, 1.5))!
    const a = applyHomography(H, { x: px.u, y: px.v })!
    const b = applyHomography(truth, { x: px.u, y: px.v })!
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.01)
    expect(Math.hypot(a.x - 2.2, a.y - 1.5)).toBeLessThan(0.01)
    expect(reprojectionRms(H, cfg.floorCalibration.map((c) => ({ x: c.image.u, y: c.image.v })), cfg.floorCalibration.map((c) => c.floor))).toBeLessThan(0.005)
  })
})

describe('projector', () => {
  it('can cover every projectable door with the default throw', () => {
    for (const f of faces) {
      const { panDeg, tiltDeg } = aimAngles(cfg.projector.position, f.center)
      const sol = solveProjection(cfg.projector, panDeg, tiltDeg, f, 250)
      expect(sol.footprint, f.id).not.toBeNull()
      expect(sol.contentFits, f.id).toBe(true)
      expect(sol.pxPerCm).toBeGreaterThan(4)
      expect(sol.projectedLux).toBeGreaterThan(200)
    }
  })
  it('places the door centre at the raster centre when aimed at it', () => {
    const f = surfaceFace(cfg.cabinets.find((c) => c.id === 'U2')!, cfg)
    const { panDeg, tiltDeg } = aimAngles(cfg.projector.position, f.center)
    const sol = solveProjection(cfg.projector, panDeg, tiltDeg, f, 250)
    const c = applyHomography(sol.prewarp!, { x: 0.5, y: 0.5 })!
    expect(c.x).toBeCloseTo(640, 0)
    expect(c.y).toBeCloseTo(360, 0)
  })
})

describe('manual projector raster mapping', () => {
  const resolution = cfg.projector.resolution
  const corners = initialRasterQuad(resolution, 1.5)

  it('warps into the edited pixel corners and rejects folded or out-of-raster rectangles', () => {
    const edited = { u: corners[0].u - 25, v: corners[0].v + 5 }
    const quad = [edited, corners[1], corners[2], corners[3]]
    expect(isRasterQuad(quad, resolution)).toBe(true)
    if (!isRasterQuad(quad, resolution)) throw new Error('Expected a valid raster quad')
    const projected = applyHomography(rasterQuadHomography(quad)!, v2(0, 0))!
    expect(projected.x).toBeCloseTo(edited.u)
    expect(projected.y).toBeCloseTo(edited.v)
    expect(isRasterQuad([quad[2], quad[1], quad[0], quad[3]], resolution)).toBe(false)
    expect(isRasterQuad([{ u: -1, v: 0 }, quad[1], quad[2], quad[3]], resolution)).toBe(false)
  })

  it('moves the whole grid without changing its shape or leaving the raster', () => {
    const shifted = translateRasterQuad(corners, { u: 5000, v: -5000 }, resolution)
    expect(shifted[1].u).toBe(resolution.width)
    expect(shifted[0].v).toBe(0)
    expect(shifted[1].u - shifted[0].u).toBe(corners[1].u - corners[0].u)
    expect(isRasterQuad(shifted, resolution)).toBe(true)
  })

  it('restores mappings by cabinet and native resolution while ignoring invalid imports', () => {
    const valid = { surfaceId: 'U1', resolution, corners }
    const imported = normaliseConfig(JSON.parse(JSON.stringify({ ...cfg, rasterMappings: [
      valid, { ...valid, surfaceId: 'missing' }, { ...valid, corners: [corners[0], corners[0], corners[2], corners[3]] },
    ] })))!
    expect(imported.rasterMappings).toEqual([valid])
    expect(rasterMappingFor(imported, 'U1')).toEqual(valid)
    expect(rasterMappingFor(imported, 'U2')).toBeUndefined()
    expect(rasterMappingFor({ ...imported, projector: { ...imported.projector, resolution: { width: 1920, height: 1080 } } }, 'U1')).toBeUndefined()
  })
})

describe('gathering ingredients', () => {
  const step = (index: number, ingredients: { name: string; amount: string }[]) => ({ index, instruction: 'x', ingredients })

  it('lists every ingredient once, in first-use order, adding up amounts in the same unit', () => {
    const recipe = { id: 'r', title: 'r', steps: [
      step(0, [{ name: 'Vegetable oil', amount: '1 tbsp' }, { name: 'Eggs', amount: '3' }]),
      step(1, [{ name: 'vegetable oil', amount: '½ tbsp' }, { name: 'Parsley', amount: 'handful' }]),
      step(2, [{ name: 'Vegetable oil', amount: '1 tbsp' }, { name: 'Parsley', amount: 'to serve' }, { name: 'Salt', amount: '' }]),
    ] }
    expect(recipeIngredients(recipe)).toEqual([
      { name: 'Vegetable oil', amount: '2½ tbsp' },
      { name: 'Eggs', amount: '3' },
      { name: 'Parsley', amount: 'handful + to serve' },
      { name: 'Salt', amount: '' },
    ])
  })

  it('the placeholder recipe is shrimp fried rice with one oil row', () => {
    expect(DEMO_RECIPE.title).toBe('Shrimp fried rice')
    expect(recipeIngredients(DEMO_RECIPE).find((i) => i.name === 'Vegetable oil')?.amount).toBe('3 tbsp')
  })

  it('while gathering, the selector hint covers every cabinet holding an ingredient', () => {
    const items = seedInventory()
    const all = taskSurfaceIds(DEMO_RECIPE, 0, items, true)
    expect(all).toEqual(expect.arrayContaining(['U3', 'U4', 'U6', 'P1']))
    expect(taskSurfaceIds(DEMO_RECIPE, 0, items).length).toBeLessThan(all.length)
  })
})

describe('wall band window', () => {
  const w = cfg.wallSurface!

  it('fills the band height at the chosen aspect and stays on the band', () => {
    const { widthM, heightM } = wallWindowSize(w)
    expect(heightM).toBeCloseTo(w.top - w.bottom, 9)
    expect(widthM).toBeCloseTo(heightM * w.aspect, 9)
    const [lo, hi] = wallCentreRange(w)
    expect(wallWindowTarget(w, v2(1.6, 1.0))).toBeCloseTo(1.6, 9)
    expect(wallWindowTarget(w, v2(0.1, 1.0))).toBeCloseTo(lo, 9)
    expect(wallWindowTarget(w, v2(4.0, 1.0))).toBeCloseTo(hi, 9)
    expect(lo - widthM / 2).toBeCloseTo(w.offset, 9)
    expect(hi + widthM / 2).toBeCloseTo(w.offset + w.width, 9)
  })

  it('places the window inside the mapped band corners', () => {
    const band = [{ u: 100, v: 200 }, { u: 1100, v: 220 }, { u: 1090, v: 520 }, { u: 110, v: 500 }] as const
    const [lo, hi] = wallCentreRange(w)
    const left = wallWindowRasterQuad(w, [...band] as never, lo)!
    const right = wallWindowRasterQuad(w, [...band] as never, hi)!
    // at the ends of travel the window's outer edge is the band's edge
    expect(left[0].u).toBeCloseTo(band[0].u, 6)
    expect(left[3].u).toBeCloseTo(band[3].u, 6)
    expect(right[1].u).toBeCloseTo(band[1].u, 6)
    expect(right[2].v).toBeCloseTo(band[2].v, 6)
    expect(left[1].u).toBeLessThan(right[1].u)
  })

  it('the window corners sit on the wall, left to right as the viewer sees them', () => {
    const q = wallWindowCorners(cfg, w, 1.6)
    expect(q[1].x).toBeGreaterThan(q[0].x)
    expect(q[0].z).toBeCloseTo(w.top, 9)
    expect(q[3].z).toBeCloseTo(w.bottom, 9)
    const side = wallWindowCorners(cfg, { ...w, wall: 'left', offset: 0.7, width: 1.4 }, 1.4)
    expect(side[1].y).toBeLessThan(side[0].y) // facing the left wall, +y is on the viewer's left
  })

  it('aiming the fixed projector at the band covers all of it', () => {
    const target = v3(w.offset + w.width / 2, 0, (w.bottom + w.top) / 2)
    const aimed = { ...cfg, projector: { ...cfg.projector, fixedAim: aimImageCenter(cfg.projector, target) } }
    const reach = wallReach(aimed)!
    expect(reach[0]).toBeLessThanOrEqual(w.offset + 0.01)
    expect(reach[1]).toBeGreaterThanOrEqual(w.offset + w.width - 0.01)
    // but not the whole back wall
    const full = wallReach(aimed, fullWallBand(aimed, w))!
    expect(full[1] - full[0]).toBeLessThan(cfg.room.width)
  })
})

const dist = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y)

describe('45° corner cabinets', () => {
  const W = cfg.room.width
  const cab = (id: string) => cfg.cabinets.find((c) => c.id === id)!

  for (const [corner, back, left] of [['U1', 'U2', 'U5'], ['B1', 'B2', 'B5']]) {
    it(`${corner}'s diagonal door runs from ${back}'s door edge to ${left}'s at 45°`, () => {
      const d = cabinetFront(cab(corner), W)
      const b = cabinetFront(cab(back), W)
      const l = cabinetFront(cab(left), W)
      // viewer's left-to-right: left-run door (U5) · corner door · back-run door (U2)
      expect(dist(d.a, l.b)).toBeLessThan(1e-9)
      expect(dist(d.b, b.a)).toBeLessThan(1e-9)
      expect(Math.abs(d.uAxis.x)).toBeCloseTo(Math.abs(d.uAxis.y), 9)
      // the door faces into the room, away from the corner
      expect(d.normal.x).toBeGreaterThan(0)
      expect(d.normal.y).toBeGreaterThan(0)
    })
  }

  it('builds and recognises a corner cabinet on any wall', () => {
    for (const wall of ['back', 'left', 'right'] as const) {
      const c = cornerCabinet({ ...cab('U2'), wall }, W, 0.65, 0.34)
      expect(cornerBoxDepth(c, W)).toBeCloseTo(0.34, 9)
      expect(c.width).toBe(c.depth)
    }
    // a back-wall cabinet nearer the right wall snaps to the back-right corner
    const r = cornerCabinet({ ...cab('U4') }, W, 0.65, 0.34)
    expect(r.offset + r.width).toBeCloseTo(W, 9)
    expect(cornerBoxDepth(r, W)).toBeCloseTo(0.34, 9)
    expect(cornerBoxDepth(cab('U2'), W)).toBeUndefined()
  })
})

describe('angled cabinet fronts', () => {
  const corner = {
    ...cfg.cabinets[0], id: 'corner', offset: 0.8, width: 0.8, depth: 0.8, elevation: 0.1,
    angledFront: { side: 'start' as const, runM: 0.3, riseM: 0.3 },
  }

  it('aims and warps projection onto the diagonal door with its measured width', () => {
    const face = surfaceFace(corner, cfg)
    expect(face.floorA).toEqual(v2(0.8, 0.5))
    expect(face.floorB.x).toBeCloseTo(1.1)
    expect(face.floorB.y).toBeCloseTo(0.8)
    expect(face.width).toBeCloseTo(Math.hypot(0.3, 0.3))
    expect(face.normal.x).toBeCloseTo(-Math.SQRT1_2)
    expect(face.normal.y).toBeCloseTo(Math.SQRT1_2)
    for (const vertex of face.content) expect(dot3(sub3(vertex, face.center), face.normal)).toBeCloseTo(0, 9)

    const projector = { ...cfg.projector, position: v3(0.2, 1.9, 1.6) }
    const { panDeg, tiltDeg } = aimImageCenter(projector, face.center)
    const solution = solveProjection(projector, panDeg, tiltDeg, face, 250)
    expect(solution.contentFits).toBe(true)
    expect(applyHomography(solution.prewarp!, v2(0, 0))?.x).toBeCloseTo(solution.prewarpPixels![0].u)
    expect(applyHomography(solution.prewarp!, v2(1, 1))?.y).toBeCloseTo(solution.prewarpPixels![2].v)
  })

  it('keeps a fully angled door oriented into the room on either side wall', () => {
    const fullAngle = { side: 'end' as const, runM: corner.width, riseM: corner.depth }
    for (const wall of ['left', 'right'] as const) {
      const cabinet = { ...corner, wall, angledFront: fullAngle }
      expect(cabinetFootprint(cabinet, cfg.room.width)).toHaveLength(3)
      const face = surfaceFace(cabinet, cfg)
      expect(face.normal.x).toBeCloseTo(wall === 'left' ? Math.SQRT1_2 : -Math.SQRT1_2)
      expect(face.normal.y).toBeCloseTo(Math.SQRT1_2)
    }
  })

  it('keeps the cutout clear for walking, overlapping cabinets and sightlines', () => {
    const neighbour = { ...cfg.cabinets[0], id: 'nearby', wall: 'left' as const, offset: 0.69, width: 0.15, depth: 0.88, elevation: corner.elevation }
    const room = { ...cfg, cabinets: [corner], appliances: [], countertops: [] }
    const cutout = v2(0.85, 0.74)
    expect(constrainToWalkable(cutout, room, 0.03)).toEqual(cutout)
    const pushed = constrainToWalkable(v2(0.95, 0.57), room, 0.03)
    expect((pushed.y - pushed.x + 0.3) / Math.SQRT2).toBeCloseTo(0.03)
    expect(overlappingCabinets({ ...room, cabinets: [corner, neighbour] }).size).toBe(0)
    expect(overlappingCabinets({ ...room, cabinets: [corner, { ...neighbour, offset: 0.35 }] }).size).toBe(2)

    const edges = footprintEdges(cabinetFootprint(corner, cfg.room.width))
    const box = cabinetBox(corner, cfg)
    expect(segmentHitsPrism(v3(0.8, 0.74, 0.5), v3(0.88, 0.74, 0.5), edges, box, 0.001)).toBe(false)
    expect(segmentHitsPrism(v3(0.85, 0.74, 0.5), v3(0.85, 0.3, 0.5), edges, box, 0.001)).toBe(true)
  })
})

describe('proximity + selection', () => {
  const at = (x: number, y: number) => computeProximity(cfg, faces, v2(x, y))
  it('prefers the cabinet in front of the operator', () => {
    const e = at(1.05, 1.0).filter((p) => p.eligible).sort((a, b) => a.distanceM - b.distanceM)
    expect(e[0].surfaceId).toBe('U2')
  })
  it('marks surfaces behind the operator ineligible', () => {
    const p1 = at(1.05, 1.0).find((p) => p.surfaceId === 'P1')!
    expect(p1.eligible).toBe(false)
  })
  it('applies dwell and hysteresis', () => {
    let s = initialSelection()
    s = stepSelection(s, at(1.05, 1.0), cfg.selection, 33).state
    expect(s.activeId).toBe('U2')
    // step to the U2/U3 boundary: inside hysteresis band, must not switch however long we wait
    for (let i = 0; i < 60; i++) s = stepSelection(s, at(1.45, 1.0), cfg.selection, 33).state
    expect(s.activeId).toBe('U2')
    // clearly in front of U3: switches only after dwell
    let switchedAt = -1
    for (let i = 0; i < 60 && switchedAt < 0; i++) {
      const r = stepSelection(s, at(1.85, 1.0), cfg.selection, 33)
      s = r.state
      if (r.transition) switchedAt = (i + 1) * 33
    }
    expect(s.activeId).toBe('U3')
    expect(switchedAt).toBeGreaterThanOrEqual(cfg.selection.dwellMs)
    expect(switchedAt).toBeLessThan(cfg.selection.dwellMs + 40)
  })
})

describe('body facing', () => {
  // corner between the back run (U1–U4) and the left run (U5/U6): two doors at similar range
  const p = v2(1.0, 1.0)
  const near2 = () => computeProximity(cfg, faces, p).filter((e) => e.eligible).sort((a, b) => a.distanceM - b.distanceM).slice(0, 2)

  it('has two comparable candidates at the test point', () => {
    const [a, b] = near2()
    expect(b.distanceM - a.distanceM).toBeLessThan(0.05)
    expect(new Set([a.surfaceId, b.surfaceId])).toEqual(new Set(["U2", "U5"]))
  })

  it('the surface the operator is turned toward wins a near tie', () => {
    for (const target of near2()) {
      const h = Math.atan2(target.closest.y - p.y, target.closest.x - p.x)
      const best = bestCandidate(computeProximity(cfg, faces, p, h, 0.9))
      expect(best?.surfaceId).toBe(target.surfaceId)
    }
  })

  it('a weak facing estimate has no effect (distance only)', () => {
    const plain = computeProximity(cfg, faces, p)
    const weak = computeProximity(cfg, faces, p, Math.PI / 2, 0.2)
    weak.forEach((e, i) => {
      if (Number.isFinite(e.scoreM)) expect(e.scoreM).toBeCloseTo(plain[i].scoreM, 9)
      expect(e.eligible).toBe(plain[i].eligible)
    })
  })

  it('only a confident estimate can exclude a surface the operator has turned their back on', () => {
    const away = Math.PI / 2 // facing into the room, back to the back wall
    const back = (c: number) => computeProximity(cfg, faces, v2(1.5, 0.9), away, c).find((e) => e.surfaceId === 'U3')!
    expect(back(0.95).reason).toBe('not-facing')
    expect(back(0.5).eligible).toBe(true)
  })

  it('can be switched off', () => {
    const off = { ...cfg, selection: { ...cfg.selection, useFacing: false } }
    const e = computeProximity(off, faces, p, 0, 1)
    expect(e.every((x) => Number.isNaN(x.gazeAngleDeg))).toBe(true)
  })
})

describe('layout placement', () => {
  const cab = (id: string) => cfg.cabinets.find((c) => c.id === id)!

  it('the default kitchen has no overlapping cabinets', () => {
    expect([...overlappingCabinets(cfg)]).toEqual([])
  })

  it('slides a cabinet along its wall, keeping the grab point under the cursor', () => {
    const u3 = cab('U3')
    const r = placeCabinet(cfg, u3, v2(2.6, 0.3), 0.2)
    expect(r.wall).toBe('back')
    expect(r.offset).toBeCloseTo(2.4, 2)
  })

  it('snaps an edge to a neighbouring cabinet', () => {
    const u3 = cab('U3')
    const u2 = cab('U2')
    // drop U3 so its left edge lands 2 cm past U2's right edge
    const r = placeCabinet(cfg, u3, v2(u2.offset + u2.width + 0.02 + 0.1, 0.3), 0.1)
    // lands on a cabinet edge (U2's end, or the base cabinet aligned below it)
    expect(r.snappedTo).not.toBeNull()
    const edges = cfg.cabinets.filter((c) => c.wall === 'back' && c.id !== 'U3').flatMap((c) => [c.offset, c.offset + c.width, c.offset - u3.width, c.offset + c.width - u3.width])
    expect(edges.some((e) => Math.abs(e - r.offset) < 1e-9)).toBe(true)
    expect(Math.abs(r.offset - (u2.offset + u2.width))).toBeLessThanOrEqual(0.0201)
  })

  it('stays inside the wall', () => {
    const u4 = cab('U4')
    const r = placeCabinet(cfg, u4, v2(9, 0.3), 0)
    expect(r.offset + u4.width).toBeLessThanOrEqual(cfg.room.width + 1e-9)
  })

  it('moves to another wall only when clearly nearer it', () => {
    const u1 = cab('U1')
    expect(placeCabinet(cfg, u1, v2(0.3, 0.4), 0.3).wall).toBe('back') // corner: ambiguous, stay
    const r = placeCabinet(cfg, u1, v2(0.2, 2.4), 0.3)
    expect(r.wall).toBe('left')
    expect(r.offset).toBeCloseTo(2.4 - u1.width / 2, 1)
  })

  it('flags overlaps', () => {
    const u2 = cab('U2')
    const moved = { ...cfg, cabinets: cfg.cabinets.map((c) => (c.id === 'U3' ? { ...c, offset: u2.offset + 0.2 } : c)) }
    const o = overlappingCabinets(moved)
    expect(o.has('U2') && o.has('U3')).toBe(true)
  })

  it('keeps devices inside the room on a 1 cm grid', () => {
    const p = placeDevice(cfg, v3(-1, 1.234567, 9))
    expect(p.x).toBeGreaterThan(0)
    expect(p.y).toBeCloseTo(1.23, 9)
    expect(p.z).toBeLessThan(cfg.room.height)
  })
})

describe('kitchen spec', () => {
  const cab = (id: string) => cfg.cabinets.find((c) => c.id === id)!

  it('default doors leave the content area as before (margin only)', () => {
    const f = surfaceFace(cab('U2'), cfg)
    expect(f.contentWidth).toBeCloseTo(0.7 * (1 - 2 * cfg.surfaceMargin), 9)
    expect(f.contentOffset.x).toBeCloseTo(0, 9)
    expect(f.contentOffset.y).toBeCloseTo(0, 9)
  })

  it('a bottom handle pushes content up; a shaker frame keeps it on the panel', () => {
    const c = cab('U2')
    const h = surfaceFace({ ...c, door: { handle: 'bottom', handleClearM: 0.1 } as never }, cfg)
    expect(h.contentHeight).toBeCloseTo(c.height - 0.1 - c.height * cfg.surfaceMargin, 9)
    expect(h.contentOffset.y).toBeGreaterThan(0)
    const s = surfaceFace({ ...c, door: { style: 'shaker', railM: 0.08 } as never }, cfg)
    expect(s.contentWidth).toBeCloseTo(c.width - 0.16, 9)
    // eye-level band of a tall door: top/bottom rails are outside the band, so only the width shrinks
    const p = cab('P1')
    const sp = surfaceFace({ ...p, door: { style: 'shaker', railM: 0.08 } as never }, cfg)
    expect(sp.contentHeight).toBeCloseTo(surfaceFace(p, cfg).contentHeight, 9)
  })

  it('glass doors are not projection surfaces, and the check says why', () => {
    const next = { ...cfg, cabinets: cfg.cabinets.map((c) => (c.id === 'U1' ? { ...c, door: { style: 'glass' } as never } : c)) }
    expect(projectableSurfaces(next).some((f) => f.id === 'U1')).toBe(false)
    expect(checkSpec(next, fmtMetric).some((i) => i.target === 'U1' && /glass/.test(i.message))).toBe(true)
  })

  it('lens shift: the mount aims the image centre, not the lens axis, at the door', () => {
    const proj = { ...cfg.projector, lensOffset: 1 }
    const f = faces[0]
    const a = aimImageCenter(proj, f.center)
    expect(a.tiltDeg).toBeGreaterThan(aimAngles(proj.position, f.center).tiltDeg)
    const centreRay = frustumRay(projectorPose(proj, a.panDeg, a.tiltDeg), 0, 0)
    expect(dot3(centreRay, norm3(sub3(f.center, proj.position)))).toBeCloseTo(1, 9)
  })

  it('flags elements past the wall end, a throw ratio outside the zoom range, and dim projection', () => {
    const next = {
      ...cfg,
      cabinets: cfg.cabinets.map((c) => (c.id === 'U4' ? { ...c, offset: cfg.room.width - 0.3 } : c)),
      projector: { ...cfg.projector, throwRatio: 2.5, lumens: 300 },
    }
    const issues = checkSpec(next, fmtMetric)
    expect(issues.some((i) => i.level === 'bad' && i.target === 'U4' && /past the end/.test(i.message))).toBe(true)
    expect(issues.some((i) => i.level === 'bad' && /zoom range/.test(i.message))).toBe(true)
    expect(issues.some((i) => /washes out/.test(i.message) && /lm/.test(i.message))).toBe(true)
  })

  it('the motorized demo only warns about contrast with all lights on', () => {
    const issues = checkSpec(cfg, fmtMetric)
    expect(issues.filter((i) => i.level === 'bad')).toEqual([])
    expect(issues.map((i) => i.area)).toEqual(['projector'])
    expect(surfaceOptics(cfg).every((o) => o.fits && o.inFocus && o.coverage === 'reachable')).toBe(true)
  })

  it('uses one stationary footprint before calibration and saved corners after calibration', () => {
    const fixed = createDefaultKitchen()
    expect(fixed.projector.mountMode).toBe('fixed')
    expect(projectorCoverage(fixed, faces).get('U3')?.status).toBe('reachable')
    expect(projectorCoverage(fixed, faces).get('P1')?.status).toBe('outside-raster')
    const resolution = fixed.projector.resolution
    const corners = initialRasterQuad(resolution, 1)
    const mapped = { ...fixed, rasterMappings: [{ surfaceId: 'P1', resolution, corners }] }
    expect(projectorCoverage(mapped, faces).get('U3')?.status).toBe('unmapped')
    expect(projectorCoverage(mapped, faces).get('P1')).toEqual({ status: 'reachable', mapping: mapped.rasterMappings[0] })
    expect(surfaceOptics(mapped).find((o) => o.id === 'P1')?.fits).toBe(true)
    const otherResolution = { ...mapped, projector: { ...mapped.projector, resolution: { width: 1920, height: 1080 } } }
    expect(projectorCoverage(otherResolution, faces).get('P1')?.status).toBe('outside-raster')
  })

  it('older saved configs gain the new sections', () => {
    const old = structuredClone(cfg) as Partial<typeof cfg>
    delete old.environment
    delete old.occupant
    delete old.projector?.mountMode
    delete old.projector?.fixedAim
    const n = normaliseConfig(old)!
    expect(n.environment.roomLightLux).toBeGreaterThan(0)
    expect(n.occupant.heightM).toBeGreaterThan(1)
    expect(n.projector.mountMode).toBe('fixed')
    expect(n.projector.fixedAim).toEqual(createDefaultKitchen().projector.fixedAim)
    expect(n.projector.slewRateDegPerSec).toBe(cfg.projector.slewRateDegPerSec)
    expect(normaliseConfig(cfg)?.projector.mountMode).toBe('motorized')
    expect(normaliseConfig({ version: 2 })).toBeNull()
  })

  it('formats lengths for real-world entry', () => {
    expect(fmtImperial(0.9144)).toBe('3′ 0″')
    expect(fmtImperial(0.3)).toBe('11¾″')
    expect(fmtImperial(4.2)).toBe('13′ 9⅜″')
    expect(fmtMetric(0.34)).toBe('34 cm')
    expect(fmtMetric(2.6)).toBe('2.60 m')
  })
})

describe('visibility rules', () => {
  const corner = v2(0.85, 0.85)
  const byId = (es: ReturnType<typeof computeProximity>) => Object.fromEntries(es.map((e) => [e.surfaceId, e]))

  it('with every rule off, the score is the original floor distance + facing', () => {
    const off = withoutVisibilityRules(cfg)
    for (const [x, y, h, c] of [[0.85, 0.85, null, 1], [1.5, 1.2, 1.0, 0.9], [2.2, 1.0, -Math.PI / 2, 0.5]] as const) {
      const trust = Math.min(1, Math.max(0, (c - 0.3) / 0.45))
      for (const e of computeProximity(off, faces, v2(x, y), h, c)) {
        if (!Number.isFinite(e.scoreM)) continue
        const g = h === null ? 0 : cfg.selection.gazeWeightM * trust * (1 - Math.cos(Math.atan2(e.closest.y - y, e.closest.x - x) - h))
        expect(e.scoreM).toBeCloseTo(e.distanceM + g, 9)
        expect(e.visibleFraction).toBe(1)
        expect(e.shadowFraction).toBe(0)
      }
    }
  })

  it('in a corner, side doors seen edge-on no longer tie with the ones seen square-on', () => {
    const now = byId(computeProximity(cfg, faces, corner))
    // U1 is the 45° corner door: it faces the corner of the floor, so it is seen square-on
    expect(now.U1.effDistanceM!).toBeLessThan(now.U1.distanceM * 1.2)
    const best = bestCandidate(Object.values(now))!
    expect(['U1', 'U2', 'U5']).toContain(best.surfaceId)
    // the next doors along each run are seen edge-on and fall far behind
    for (const id of ['U3', 'U6']) expect(now[id].scoreM - best.scoreM).toBeGreaterThan(0.25)
  })

  it('comfort cone: no penalty for a glance, the plain penalty from 90°', () => {
    expect(comfortPenalty(20, 30)).toBe(0)
    expect(comfortPenalty(30, 30)).toBe(0)
    expect(comfortPenalty(90, 30)).toBeCloseTo(1, 9)
    expect(comfortPenalty(180, 30)).toBeCloseTo(2, 9)
    expect(comfortPenalty(120, 30)).toBeCloseTo(1 - Math.cos((120 * Math.PI) / 180), 9)
    let prev = -1
    for (let g = 0; g <= 180; g += 5) {
      const v = comfortPenalty(g, 30)
      expect(v).toBeGreaterThanOrEqual(prev)
      prev = v
    }
  })

  it('a tall unit between the eyes and a door blocks it (or penalises it)', () => {
    const tall = { ...cfg.appliances[0], id: 'TALL', label: 'Tall unit', wall: 'left' as const, offset: 0.4, width: 0.6, depth: 0.9, elevation: 0, height: 2.2 }
    const withTall = { ...cfg, appliances: [...cfg.appliances, tall] }
    const f = projectableSurfaces(withTall)
    const p = v2(1.2, 1.1)
    const ex = byId(computeProximity(withTall, f, p))
    expect(ex.U1.reason).toBe('occluded')
    expect(ex.U1.blockedBy).toBe('TALL')
    expect(ex.U3.visibleFraction).toBe(1)
    const pen = byId(computeProximity({ ...withTall, selection: { ...withTall.selection, sightline: 'penalise' } }, f, p))
    expect(pen.U1.eligible).toBe(true)
    expect(pen.U1.scoreM - pen.U1.effDistanceM!).toBeCloseTo(withTall.selection.occlusionPenaltyM * (1 - pen.U1.visibleFraction!), 9)
    const off = byId(computeProximity({ ...withTall, selection: { ...withTall.selection, sightline: 'off' } }, f, p))
    expect(off.U1.eligible).toBe(true)
    expect(off.U1.visibleFraction).toBe(1)
  })

  it("the operator's own shadow excludes a door they are standing in front of", () => {
    const tallPerson = { ...cfg, occupant: { ...cfg.occupant, heightM: 1.9 } }
    const f = projectableSurfaces(tallPerson)
    const p = v2(1.2, 0.75) // at the counter, between the projector and U2
    const e = byId(computeProximity(tallPerson, f, p))
    expect(e.U2.reason).toBe('shadowed')
    expect(e.U2.shadowFraction!).toBeGreaterThanOrEqual(0.4)
    expect(e.U3.shadowFraction).toBe(0)
    expect(bestCandidate(Object.values(e))?.surfaceId).not.toBe('U2')
    const off = byId(computeProximity({ ...tallPerson, selection: { ...tallPerson.selection, bodyShadow: 'off' } }, f, p))
    expect(off.U2.eligible).toBe(true)
    // standing well clear of the beam casts no shadow
    expect(byId(computeProximity(tallPerson, f, v2(1.2, 1.6))).U2.shadowFraction).toBe(0)
  })

  it('walking fallback: a faded heading still breaks a tie', () => {
    const p = v2(1.0, 1.0) // corner: U2 and U5 tie within 2 mm
    const towardBack = -Math.PI / 2
    const faded = 0.2 // below the trust floor: facing alone has no effect
    const plain = byId(computeProximity(cfg, faces, p, towardBack, faded))
    expect(Math.abs(plain.U2.scoreM - plain.U5.scoreM)).toBeLessThan(0.01)
    const fb = { ...cfg, selection: { ...cfg.selection, walkingFallback: true } }
    const e = computeProximity(fb, faces, p, towardBack, faded)
    expect(bestCandidate(e)?.surfaceId).toBe('U2')
    // it never excludes a door
    expect(e.filter((x) => x.reason === 'not-facing')).toHaveLength(0)
  })

  it('recipe hint favours the door holding the current ingredient', () => {
    const p = v2(1.0, 1.0)
    const hint = { ...cfg, selection: { ...cfg.selection, taskHint: true } }
    expect(bestCandidate(computeProximity(hint, faces, p, null, 1, { taskSurfaceIds: ['U5'] }))?.surfaceId).toBe('U5')
    expect(bestCandidate(computeProximity(hint, faces, p, null, 1, { taskSurfaceIds: ['U2'] }))?.surfaceId).toBe('U2')
    // switched off, the context is ignored
    const e = computeProximity(cfg, faces, p, null, 1, { taskSurfaceIds: ['U5'] })
    expect(e.every((x) => !x.taskBonusM)).toBe(true)
  })

  it('maps recipe step ingredients to cabinets', () => {
    const item = (name: string, cabinetId: string): InventoryItem => ({ id: name, name, quantity: 1, unit: 'pcs', reorderAt: 0, cabinetId, shelf: 0, openedOn: null, expiresOn: null, updatedAt: '' })
    const recipe = { id: 'r', title: 'r', steps: [{ index: 0, instruction: '', ingredients: [{ name: 'Ground cumin', amount: '1 tsp' }, { name: 'Smoked paprika', amount: '1 tsp' }, { name: 'Saffron', amount: 'a pinch' }] }] }
    expect(taskSurfaceIds(recipe, 0, [item('Ground cumin', 'U3'), item('Smoked paprika', 'U3'), item('Rice', 'U1')])).toEqual(['U3'])
    expect(taskSurfaceIds(recipe, 5, [])).toEqual([])
  })
})
