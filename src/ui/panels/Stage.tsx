import type { ModuleId } from '../../state/store'
import { CalibrationStage } from './calibration'
import { HealthStage } from './health'
import { InventoryStage } from './inventory'
import { ProjectionStage } from './projection'
import { ProximityStage } from './proximity'
import { VisionStage } from './vision'
import { VoiceStage } from './voice'

/**
 * Secondary visualization under the 3D workspace for modules whose primary
 * artefact is not spatial (camera image, raster, tables). The twin module
 * gives the whole centre to the 3D view.
 */
const STAGES: Partial<Record<ModuleId, () => React.ReactElement>> = {
  vision: VisionStage,
  proximity: ProximityStage,
  projection: ProjectionStage,
  voice: VoiceStage,
  inventory: InventoryStage,
  health: HealthStage,
  calibration: CalibrationStage,
}

export const hasStage = (m: ModuleId) => m in STAGES

export function Stage({ module }: { module: ModuleId }) {
  const S = STAGES[module]
  return S ? <S /> : null
}

export function StageTitle({ children, aside, action }: { children: React.ReactNode; aside?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex h-7 shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap border-b border-line px-3">
      <span className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-dim">{children}</span>
      <div className="flex-1" />
      <div className="min-w-0 truncate">{aside}</div>
      {action}
    </div>
  )
}
