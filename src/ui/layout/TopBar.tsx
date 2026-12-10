import { useState } from 'react'
import { isGathering, recipeDefinition } from '../../config/recipe'
import { PROVENANCE_INFO, type Provenance } from '../../contracts/provenance'
import { startProvider } from '../../state/runtime'
import { app, useApp } from '../../state/store'
import { Prov } from '../common/primitives'
import { fmt } from '../common/theme'

export function TopBar() {
  const kind = useApp((s) => s.providerKind)
  const status = useApp((s) => s.providerStatus)
  const detail = useApp((s) => s.providerDetail)
  const t = useApp((s) => s.frame?.t ?? 0)
  const timeScale = useApp((s) => s.timeScale)
  const liveUrl = useApp((s) => s.liveUrl)
  const recipe = useApp((s) => s.recipe)
  const definition = recipeDefinition(recipe)
  const [url, setUrl] = useState(liveUrl)

  const setScale = (scale: number) => {
    app.set({ timeScale: scale })
    app.get().send({ type: 'sim.timeScale', scale })
  }
  const statusColor = status === 'running' ? 'bg-teal' : status === 'connecting' ? 'bg-amber pulse' : status === 'idle' ? 'bg-fg-mute' : 'bg-rose pulse'

  return (
    <header className="flex h-11 min-w-0 items-center gap-4 overflow-hidden whitespace-nowrap border-b border-line bg-ink-900 px-4">
      <div className="inline-flex gap-0.5 rounded-[3px] border border-line bg-ink-950/60 p-0.5">
        {(['simulation', 'webcam', 'hardware'] as const).map((k) => (
          <button
            key={k}
            onClick={() => {
              if (k === 'hardware') app.set({ liveUrl: url })
              startProvider(k)
            }}
            className={`rounded-[2px] px-3 py-1 text-[12.5px] ${kind === k ? (k === 'simulation' ? 'bg-violet font-medium text-ink-950' : 'bg-cyan font-medium text-ink-950') : 'text-fg-dim hover:text-fg'}`}
            title={k === 'simulation' ? 'Self-contained simulator, no hardware required'
              : k === 'webcam' ? 'Use a camera on this computer: pose tracking runs in the browser, nothing to install'
              : 'Connect to the FastAPI backend over WebSocket'}
          >
            {k === 'simulation' ? 'Simulation' : k === 'webcam' ? 'Webcam' : 'Live hardware'}
          </button>
        ))}
      </div>
      {kind === 'hardware' && (
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              app.set({ liveUrl: url })
              startProvider('hardware')
            }
          }}
          className="w-[250px] rounded-[2px] border border-line-strong bg-ink-950 px-2 py-1 font-mono text-[11.5px] text-fg outline-none focus:border-cyan/70"
        />
      )}
      <div className="flex items-center gap-2">
        <span className={`inline-block h-[7px] w-[7px] rounded-full ${statusColor}`} />
        <span className="font-mono text-[11.5px] uppercase text-fg-dim">{status}</span>
        {detail && kind === 'hardware' && <span className="max-w-[200px] truncate font-mono text-[11px] text-fg-mute">{detail}</span>}
        {detail && kind === 'webcam' && status !== 'running' && (
          <span className={`max-w-[360px] truncate text-[12px] ${status === 'error' ? 'text-rose' : 'text-fg-mute'}`} title={detail}>{detail}</span>
        )}
        {kind === 'webcam' && status === 'error' && <button className="text-[12px] text-cyan hover:underline" onClick={() => startProvider('webcam')}>Try again</button>}
      </div>
      <div className="h-5 w-px bg-line" />
      <div className="flex items-center gap-2 font-mono">
        <span className="text-[11px] text-fg-mute">T+</span>
        <span className="tnum text-[14px] text-fg">{fmt.clock(t)}</span>
        {kind === 'simulation' && (
          <div className="ml-1 inline-flex gap-0.5 rounded-[3px] border border-line bg-ink-950/60 p-0.5">
            {[0, 0.25, 1, 2, 4].map((s) => (
              <button
                key={s}
                onClick={() => setScale(s)}
                className={`rounded-[2px] px-2 py-[2px] text-[11px] ${timeScale === s ? 'bg-violet font-medium text-ink-950' : 'text-fg-dim hover:text-fg'}`}
                title={s === 0 ? 'Pause simulation clock' : `${s}× simulation speed`}
              >
                {s === 0 ? '❚❚' : `${s}×`}
              </button>
            ))}
          </div>
        )}
      </div>
      {recipe && (
        <>
          <div className="h-5 w-px bg-line" />
          <div className="truncate text-[12.5px] text-fg-dim">
            {definition.title} · {isGathering(recipe) ? <span className="text-teal">gather ingredients</span> : <>
              step <span className="font-mono text-teal">{recipe.stepIndex + 1}</span>
              <span className="font-mono text-fg-mute">/{definition.steps.length}</span>
            </>}
          </div>
        </>
      )}
      <div className="flex-1" />
      <div className="flex shrink-0 items-center gap-1" title="Provenance tags: hover each for its meaning">
        {(Object.keys(PROVENANCE_INFO) as Provenance[]).map((p) => (
          <span key={p} title={`${PROVENANCE_INFO[p].label}: ${PROVENANCE_INFO[p].description}`}>
            <Prov p={p} />
          </span>
        ))}
      </div>
    </header>
  )
}
