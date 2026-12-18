import { useEffect } from 'react'
import { useProjectorOutput } from '../state/projectorOutput'
import { useApp } from '../state/store'
import { voiceCabinets } from '../voiceviz/projectionSettings'
import { nextBeat, previousBeat, resetBeat, setVoice, usePotluck, type Voice } from './performance'
import { preloadRecordings } from './recordings'
import { BEATS, FONTS, potluckActive } from './script'
import { useLiveMic } from './useLiveMic'

const VOICES: { id: Voice; label: string }[] = [{ id: 'recorded', label: 'Recorded' }, { id: 'browser', label: 'Browser' }]

const toggleClass = (on: boolean) => `pointer-events-auto cursor-pointer border px-2 py-1 ${on ? 'border-cyan/70 bg-cyan/15 text-cyan' : 'border-line hover:border-cyan/50'}`

const BUTTON = 'pointer-events-auto cursor-pointer border border-line bg-ink-850 px-4 py-2 text-[14px] hover:border-cyan/50 disabled:cursor-default disabled:opacity-40'

/** Operator buttons and prompt strip. Mounted once in the dashboard, never in the projector output. */
export function PotluckController() {
  return potluckActive ? <ActiveController /> : null
}

function ActiveController() {
  const mode = useProjectorOutput((s) => s.mode)
  const config = useApp((s) => s.config)
  const voice = usePotluck((s) => s.voice)
  const font = usePotluck((s) => s.font)
  const bright = usePotluck((s) => s.bright)
  const beat = usePotluck((s) => s.beat)

  const micWarning = useLiveMic()

  useEffect(preloadRecordings, [])

  const unmapped = voiceCabinets(config).filter((c) => !c.mapped).map((c) => c.label)
  const warnings = [
    unmapped.length > 0 && `Not mapped, so not used: ${unmapped.join(', ')}`,
    mode !== 'blackout' && mode !== 'project' && 'Select Blackout in 04 Projection to show the demo',
    micWarning,
  ].filter(Boolean)
  const next = BEATS[beat + 1]

  return (
    <div role="status" aria-label="Potluck demo" className="pointer-events-none fixed bottom-[236px] left-1/2 z-[70] w-[560px] max-w-[90vw] -translate-x-1/2 border border-line bg-ink-900/95 px-4 py-2.5 text-[13px] text-fg shadow-lg">
      <div className="flex items-center gap-1.5 text-[11px] text-fg-mute">
        <span className="mr-auto">Potluck · beat {beat} of {BEATS.length - 1}</span>
        <label className="flex items-center gap-1.5">
          Font
          <select value={font} onChange={(e) => usePotluck.setState({ font: Number(e.target.value) })}
            className="pointer-events-auto mr-2 cursor-pointer border border-line bg-ink-850 px-1.5 py-1 text-fg">
            {FONTS.map(({ label }, i) => <option key={label} value={i}>{label}</option>)}
          </select>
        </label>
        {[true, false].map((value) => (
          <button key={String(value)} type="button" aria-pressed={bright === value} onClick={() => usePotluck.setState({ bright: value })}
            title="Door background. Can be switched at any point" className={toggleClass(bright === value)}>
            {value ? 'Bright' : 'Dark'}
          </button>
        ))}
        <span className="ml-2" title="Switching voice resets the script">Voice</span>
        {VOICES.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={voice === id} onClick={() => setVoice(id)}
            className={toggleClass(voice === id)}>
            {label}
          </button>
        ))}
      </div>
      <p className="mt-1 text-[15px]">
        {next ? next.person ? `Person: “${next.person}”` : '(pause, then next)' : 'End of script'}
      </p>
      {warnings.map((warning) => <p key={String(warning)} className="mt-1 text-amber">⚠ {warning}</p>)}
      <div className="mt-2 flex gap-2">
        <button type="button" className={BUTTON} onClick={resetBeat}>Reset</button>
        <button type="button" className={BUTTON} disabled={beat === 0} onClick={previousBeat}>← Back</button>
        <button type="button" className={`${BUTTON} flex-1`} disabled={!next} onClick={nextBeat}>Next →</button>
      </div>
    </div>
  )
}
