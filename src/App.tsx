import { useEffect } from 'react'
import { PotluckController } from './potluck-demo/PotluckController'
import { startProvider } from './state/runtime'
import { app, launchInLive, useApp } from './state/store'
import { ProjectorOutputWindow } from './ui/common/ProjectorOutput'
import { BottomDeck } from './ui/deck/BottomDeck'
import { NavRail } from './ui/layout/NavRail'
import { TopBar } from './ui/layout/TopBar'
import { RightPanel } from './ui/panels/RightPanel'
import { Stage, hasStage } from './ui/panels/Stage'
import { TwinViewport } from './ui/twin/TwinViewport'
import { useMaximizeKeys } from './ui/common/Maximizable'

export default function App() {
  const module = useApp((s) => s.module)
  useEffect(() => {
    if (launchInLive) app.setModule('projection')
    startProvider(launchInLive ? 'hardware' : 'simulation')
  }, [])
  const stage = hasStage(module)
  // a maximized panel sits inside the centre column: lift the column above the sidebar
  const maximized = useApp((s) => s.maximized !== null)
  useMaximizeKeys()
  return (
    <div className="grid h-full grid-cols-[236px_minmax(0,1fr)_356px] bg-ink-950 text-fg">
      <NavRail />
      <div className={`relative ${maximized ? 'z-[60]' : 'z-0'} grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)_224px] overflow-hidden`}>
        <TopBar />
        <main className={`grid min-h-0 min-w-0 ${stage ? 'grid-rows-[minmax(0,1fr)_minmax(0,1.05fr)]' : 'grid-rows-1'}`}>
          <div className="relative min-h-0 overflow-hidden">
            <TwinViewport />
          </div>
          {stage && (
            <div className="min-h-0 border-t border-line bg-ink-900">
              <Stage module={module} />
            </div>
          )}
        </main>
        <BottomDeck />
      </div>
      <aside className="relative z-10 min-h-0 overflow-y-auto border-l border-line bg-ink-900">
        <RightPanel module={module} />
      </aside>
      <ProjectorOutputWindow />
      <PotluckController />
    </div>
  )
}
