import { useApp } from '../state/store'
import { Section, Seg } from '../ui/common/primitives'
import { useVoiceProjection, voiceCabinets, voiceTarget } from './projectionSettings'
import { VISUALIZERS } from './visualizers'

const SELECT = 'min-w-0 flex-1 border border-line bg-ink-850 px-1.5 py-1 font-mono text-[11.5px] text-fg outline-none focus:border-cyan/50 disabled:opacity-50'

/** Pick the cabinet and the visual for projected voice feedback. */
export function VoiceProjectionControls() {
  const cfg = useApp((s) => s.config)
  const { enabled, cabinetId, visual, idle } = useVoiceProjection()
  const cabinets = voiceCabinets(cfg)
  const target = voiceTarget(cfg, cabinetId)
  const firstMapped = cabinets.find((c) => c.mapped)
  const set = useVoiceProjection.setState

  return (
    <Section title="Voice on projector" aside={<a href="/voice-viz.html" target="_blank" rel="noreferrer" className="hover:underline">Visualizer lab ↗</a>}>
      <label className="mb-2 flex items-center gap-2 text-[12px] text-fg-dim">
        <input type="checkbox" checked={enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        Show my voice and replies on a cabinet
      </label>
      <div className="mb-1.5 flex items-center gap-2 text-[12px]">
        <span className="w-14 shrink-0 text-fg-mute">Cabinet</span>
        <select aria-label="Cabinet for voice feedback" disabled={!enabled} className={SELECT} value={cabinetId ?? ''}
          onChange={(e) => set({ cabinetId: e.target.value || null })}>
          <option value="">Auto: {firstMapped ? `first mapped (${firstMapped.label})` : 'first mapped cabinet'}</option>
          {cabinets.map((c) => (
            <option key={c.id} value={c.id} disabled={!c.mapped}>{c.label}{c.mapped ? '' : ' (not mapped)'}</option>
          ))}
        </select>
      </div>
      <div className="mb-1.5 flex items-center gap-2 text-[12px]">
        <span className="w-14 shrink-0 text-fg-mute">Visual</span>
        <select aria-label="Voice visual" disabled={!enabled} className={SELECT} value={visual} onChange={(e) => set({ visual: e.target.value })}>
          {VISUALIZERS.map((v) => <option key={v.id} value={v.id}>{v.name}{v.id === 'ribbon' ? ' (default)' : ''}</option>)}
        </select>
      </div>
      <div className="mb-2 flex items-center gap-2 text-[12px]">
        <span className="w-14 shrink-0 text-fg-mute">At rest</span>
        <Seg value={idle} onChange={(v) => set({ idle: v })} options={[
          { value: 'fade', label: 'Fade out', title: 'Hide the visual when nobody is talking' },
          { value: 'heartbeat', label: 'Heartbeat', title: 'Keep a slow pulse on the cabinet at rest' },
        ]} />
      </div>
      <p className="text-[11.5px] leading-snug text-fg-mute">
        {!enabled ? 'Voice feedback is off.'
          : !target ? 'Map a cabinet in 04 Projection (Edit corners) to project voice feedback.'
          : `Projects on ${target.label} while the projector output is on. It stays on this cabinet and does not follow you.`}
      </p>
    </Section>
  )
}
