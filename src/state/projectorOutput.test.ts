import { afterEach, describe, expect, it } from 'vitest'
import { createDefaultKitchen } from '../config/defaultKitchen'
import { WALL_SURFACE_ID } from '../contracts/kitchen'
import { initialRasterQuad, rasterMappingFor } from '../spatial/rasterMapping'
import { adjacentCalibrationCabinet, setRasterMapping, stepCalibrationCabinet, useProjectorOutput } from './projectorOutput'
import { app } from './store'

const originalConfig = app.get().config
const originalOutput = useProjectorOutput.getState()

afterEach(() => {
  app.set({ config: originalConfig })
  useProjectorOutput.setState(originalOutput)
})

describe('cabinet mapping navigation', () => {
  it('moves in cabinet mapping order, skips non-projectable cabinets and wraps', () => {
    const config = createDefaultKitchen()
    config.cabinets.find((cabinet) => cabinet.id === 'U2')!.projectable = false
    expect(adjacentCalibrationCabinet(config, 'U1', 1)).toBe('U3')
    expect(adjacentCalibrationCabinet(config, 'U3', -1)).toBe('U1')
    expect(adjacentCalibrationCabinet(config, 'P1', 1)).toBe('U1')
    expect(adjacentCalibrationCabinet(config, WALL_SURFACE_ID, -1)).toBe('P1')
    expect(adjacentCalibrationCabinet(config, null, 1)).toBe('U3')
  })

  it('keeps saved corners when moving to another cabinet and back', () => {
    const config = createDefaultKitchen()
    const resolution = config.projector.resolution
    const corners = initialRasterQuad(resolution, 1)
    app.set({ config })
    useProjectorOutput.setState({ mode: 'calibrate', cabinetId: 'U1', draft: null })
    setRasterMapping('U1', resolution, corners)
    stepCalibrationCabinet(1)
    expect(useProjectorOutput.getState().cabinetId).toBe('U2')
    expect(rasterMappingFor(app.get().config, 'U2')).toBeUndefined()
    stepCalibrationCabinet(-1)
    expect(useProjectorOutput.getState().cabinetId).toBe('U1')
    expect(rasterMappingFor(app.get().config, 'U1')?.corners).toEqual(corners)
  })

  it('ignores navigation while a mapping drag is active or output is playing', () => {
    const config = createDefaultKitchen()
    const resolution = config.projector.resolution
    app.set({ config })
    const draft = { surfaceId: 'U1', resolution, corners: initialRasterQuad(resolution, 1) }
    useProjectorOutput.setState({ mode: 'calibrate', cabinetId: 'U1', draft })
    stepCalibrationCabinet(1)
    expect(useProjectorOutput.getState().cabinetId).toBe('U1')
    useProjectorOutput.setState({ mode: 'project', draft: null })
    stepCalibrationCabinet(1)
    expect(useProjectorOutput.getState().cabinetId).toBe('U1')
  })
})
