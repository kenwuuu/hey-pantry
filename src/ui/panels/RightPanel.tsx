import type { ModuleId } from '../../state/store'
import { MODULES } from '../layout/NavRail'
import { CalibrationPanel } from './calibration'
import { HealthPanel } from './health'
import { InventoryPanel } from './inventory'
import { KitchenPanel } from './kitchen'
import { OperatorSection } from './OperatorSection'
import { ProjectionPanel } from './projection'
import { ProximityPanel } from './proximity'
import { TwinPanel } from './twin'
import { VisionPanel } from './vision'
import { VoicePanel } from './voice'

const PANELS: Record<ModuleId, () => React.ReactElement> = {
  twin: TwinPanel,
  vision: VisionPanel,
  proximity: ProximityPanel,
  projection: ProjectionPanel,
  voice: VoicePanel,
  inventory: InventoryPanel,
  health: HealthPanel,
  kitchen: KitchenPanel,
  calibration: CalibrationPanel,
}

export function RightPanel({ module }: { module: ModuleId }) {
  const m = MODULES.find((x) => x.id === module)!
  const P = PANELS[module]
  return (
    <div>
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-ink-900 px-4 py-3">
        <div className="font-mono text-[12px] font-medium uppercase leading-snug tracking-[0.2em] text-fg">
          Telemetry &amp; controls
          <div className="text-cyan">
            {m.code} · {m.label}
          </div>
        </div>
      </div>
      <OperatorSection />
      <P />
    </div>
  )
}
