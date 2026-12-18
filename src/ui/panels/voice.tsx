import { useState } from 'react'
import type { CommandStatus } from '../../contracts/voice'
import { len3, sub3, v3 } from '../../spatial/vec'
import { stopReadingRecipe, useRecipeSpeech } from '../../state/recipeSpeech'
import { app, useApp } from '../../state/store'
import { SAMPLE_UTTERANCES } from '../../voice/parser'
import { useSpeechRecognition } from '../../voice/useSpeechRecognition'
import { VoiceProjectionControls } from '../../voiceviz/VoiceProjectionControls'
import { Prov, Readout, Section } from '../common/primitives'
import { fmt } from '../common/theme'
import { StageTitle } from './Stage'

const STATUS_CLS: Record<CommandStatus, string> = {
  executed: 'text-teal',
  failed: 'text-rose',
  rejected: 'text-amber',
  pending: 'text-fg-dim',
}

const GRAMMAR: [string, string][] = [
  ['recipe.next / previous / repeat', '"next step", "go back", "repeat"'],
  ['recipe.goto', '"go to step 4"'],
  ['recipe.gather', '"show the ingredients", "what do I need"'],
  ['recipe.ingredientLocations', '"where are the ingredients for shrimp fried rice?"'],
  ['animation.trace / wave / ripple', '"trace individual cabinets", "trace cabinet groups", "play a wave on cabinet U2", "play a ripple and hold"'],
  ['inventory.locate', '"where is the cumin"'],
  ['inventory.add', '"add two cans of chickpeas [to P1]"'],
  ['inventory.use', '"used 200 grams of rice", "we\'re out of oil"'],
  ['projection.pin / release', '"lock here", "project on U4", "follow me"'],
  ['lights.set', '"lights off", "dim the lights to 40 percent"'],
]

export function VoicePanel() {
  const [text, setText] = useState('')
  const cfg = useApp((s) => s.config)
  const voice = useApp((s) => s.voice)
  const locations = useApp((s) => s.recipeLocations)
  const speechError = useRecipeSpeech((s) => s.error)
  const mic = useSpeechRecognition()
  const truth = useApp((s) => s.frame?.truth?.position ?? s.frame?.track.position ?? null)
  const micDist = truth ? len3(sub3(v3(truth.x, truth.y, 1.6), cfg.projector.position)) : NaN
  const say = (t: string, asrConfidence?: number) => {
    if (!t.trim()) return
    mic.cancel()
    app.get().send({ type: 'voice.utterance', transcript: t.trim(), asrConfidence })
    setText('')
  }
  const executed = voice.filter((v) => v.status === 'executed').length
  const confidence = voice.flatMap((v) => v.asrConfidence == null ? [] : [v.asrConfidence])
  const meanAsr = confidence.reduce((s, v) => s + v, 0) / confidence.length
  const meanLat = voice.length ? voice.reduce((s, v) => s + v.latencyMs, 0) / voice.length : NaN

  return (
    <div>
      <Section title="Voice command">
        {mic.supported ? (
          <button
            type="button"
            onClick={() => {
              if (mic.listening) mic.cancel()
              else {
                stopReadingRecipe()
                mic.listen(say)
              }
            }}
            className="mb-2 border border-cyan/50 bg-cyan/10 px-2 py-1 font-mono text-[11px] uppercase text-cyan"
          >
            {mic.listening ? 'Cancel listening' : 'Speak command'}
          </button>
        ) : <p className="mb-2 text-[11px] text-fg-dim">Speech recognition is unavailable in this browser. Type a command below.</p>}
        <div role="status" className="text-[11px] text-fg-dim">
          {mic.listening ? 'Listening…' : mic.error || speechError}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            say(text)
          }}
          className="flex gap-1"
        >
          <input
            aria-label="Type a voice command"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder='Where are the ingredients for shrimp fried rice?'
            className="min-w-0 flex-1 border border-line bg-ink-850 px-2 py-1 font-mono text-[12px] text-fg outline-none placeholder:text-fg-mute focus:border-cyan/50"
          />
          <button type="submit" className="border border-cyan/50 bg-cyan/10 px-2 font-mono text-[11px] uppercase text-cyan">
            Send
          </button>
        </form>
        <div className="mt-2 flex flex-wrap gap-1">
          {SAMPLE_UTTERANCES.map((u) => (
            <button key={u} onClick={() => say(u)} className="border border-line px-1.5 py-[1px] font-mono text-[11px] text-fg-dim hover:border-line-strong hover:text-fg">
              {u}
            </button>
          ))}
        </div>
      </Section>

      {locations && (
        <Section title={locations.recipe.title} aside={<button type="button" className="text-[11px] text-cyan" onClick={() => app.set({ recipeLocations: null })}>Dismiss</button>}>
          <dl className="font-mono text-[11px]">
            {locations.ingredients.map(({ name, locations: places }) => (
              <div key={name} className="flex justify-between gap-2 border-b border-line/60 py-1 last:border-0">
                <dt>{name}</dt>
                <dd className="text-right text-fg-dim">{places.map(({ label, shelf }) => `${label} · shelf ${shelf}`).join(', ') || 'Unknown'}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      <VoiceProjectionControls />

      <Section title="Acoustic path" aside={<Prov p="DER" />}>
        <Readout label="mic array" value={`ceiling @ ${cfg.projector.id}`} p="CFG" />
        <Readout label="speaker → mic distance" value={fmt.n(micDist, 2)} unit="m" p="DER" />
        <Readout label="ASR reject threshold" value="0.60" p="CFG" />
        <div className="mt-1 font-mono text-[10.5px] leading-snug text-fg-mute">ASR confidence falls with distance to the array and near the range hood (fan noise). Walk to the range and compare.</div>
      </Section>

      <Section title="Session" aside={<Prov p="DER" />}>
        <Readout label="commands" value={voice.length} />
        <Readout label="executed" value={`${executed} (${voice.length ? Math.round((executed / voice.length) * 100) : 0}%)`} />
        <Readout label="mean ASR confidence" value={fmt.n(meanAsr, 3)} p="MEAS" />
        <Readout label="mean handling latency" value={fmt.i(meanLat)} unit="ms" p="MEAS" />
      </Section>

      <Section title="Grammar">
        <div className="space-y-1">
          {GRAMMAR.map(([i, ex]) => (
            <div key={i} className="font-mono text-[11px]">
              <div className="text-teal">{i}</div>
              <div className="text-fg-mute">{ex}</div>
            </div>
          ))}
        </div>
      </Section>
    </div>
  )
}

export function VoiceStage() {
  const voice = useApp((s) => s.voice)
  const rows = [...voice].reverse()
  return (
    <div className="flex h-full min-h-0 flex-col">
      <StageTitle aside={<span className="font-mono text-[10.5px] text-fg-mute">newest first · {voice.length} commands</span>}>voice command history</StageTitle>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full font-mono text-[11.5px]">
          <thead className="sticky top-0 bg-ink-900 text-left text-[10.5px] uppercase tracking-wider text-fg-mute">
            <tr>
              <th className="px-2.5 py-1.5 font-normal">time</th>
              <th className="font-normal">transcript</th>
              <th className="font-normal">
                ASR <Prov p="MEAS" />
              </th>
              <th className="font-normal">intent · slots</th>
              <th className="font-normal">resulting action</th>
              <th className="font-normal">status</th>
              <th className="pr-2.5 text-right font-normal">latency</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v) => (
              <tr key={v.id} className="border-t border-line/60 align-top hover:bg-ink-800">
                <td className="tnum px-2.5 py-1 text-fg-mute">
                  {fmt.wall(v.wallMs)}
                  <div className="text-[10px]">T+{fmt.clock(v.t)}</div>
                </td>
                <td className="py-1 pr-2 text-fg">“{v.transcript}”</td>
                <td className={`tnum py-1 ${v.asrConfidence != null && v.asrConfidence < 0.6 ? 'text-amber' : 'text-fg-dim'}`}>{fmt.n(v.asrConfidence, 3)}</td>
                <td className="py-1 pr-2">
                  <span className={v.intent.name === 'unknown' ? 'text-fg-mute' : 'text-teal'}>{v.intent.name}</span>
                  {Object.keys(v.intent.slots).length > 0 && (
                    <div className="text-[10.5px] text-fg-mute">
                      {Object.entries(v.intent.slots)
                        .map(([k, x]) => `${k}=${x}`)
                        .join(' ')}
                    </div>
                  )}
                </td>
                <td className="py-1 pr-2 text-fg-dim">
                  {v.action}
                  {v.detail && <div className="text-[10.5px] text-fg-mute">{v.detail}</div>}
                </td>
                <td className={`py-1 uppercase ${STATUS_CLS[v.status]}`}>{v.status}</td>
                <td className="tnum py-1 pr-2.5 text-right text-fg-dim">{v.latencyMs} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="px-3 py-6 text-center font-mono text-[11.5px] text-fg-mute">No commands yet. Speak or type a command from the panel →</div>}
      </div>
    </div>
  )
}
