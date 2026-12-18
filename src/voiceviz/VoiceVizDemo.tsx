import { useEffect, useRef, useState } from 'react'
import type { ParsedIntent } from '../contracts/voice'
import { parseUtterance, SAMPLE_UTTERANCES } from '../voice/parser'
import { useSpeechRecognition } from '../voice/useSpeechRecognition'
import { VoiceAudio, type AudioFrame } from './audio'
import { VISUALIZERS, type Draw, type Visualizer } from './visualizers'

/** What the service would say back. A stand-in for the real backend reply. */
function replyFor(intent: ParsedIntent): string {
  const s = intent.slots
  switch (intent.name) {
    case 'recipe.next': return 'Okay. Next step: add the rice and stir fry for two minutes.'
    case 'recipe.previous': return 'Going back one step.'
    case 'recipe.repeat': return 'Here it is again: whisk the eggs with a pinch of salt.'
    case 'recipe.goto': return `Jumping to step ${s.step ?? s.index ?? 'three'}.`
    case 'recipe.gather':
    case 'recipe.ingredientLocations': return 'You will need rice, shrimp, eggs and soy sauce. I am lighting up their cabinets now.'
    case 'inventory.locate': return `The ${s.item ?? 'item'} is in the upper cabinet, second from the left.`
    case 'inventory.add': return 'Added to your pantry.'
    case 'inventory.use': return 'Got it, I updated the inventory.'
    case 'animation.trace':
    case 'animation.wave': return 'Playing that on the cabinets.'
    case 'projection.pin': return 'Locked the projection here.'
    case 'projection.release': return 'Okay, I will follow you.'
    case 'lights.set': return 'Adjusting the lights.'
    default: return 'Sorry, I did not catch that. Try saying next step.'
  }
}

type ReplyMode = 'tts' | 'webaudio'

export default function VoiceVizDemo() {
  const [audio] = useState(() => new VoiceAudio())
  const [draws] = useState(() => new Set<(f: AudioFrame) => void>())
  const meters = useRef<{ user: HTMLDivElement | null; assistant: HTMLDivElement | null; source: HTMLSpanElement | null }>({ user: null, assistant: null, source: null })
  const mic = useSpeechRecognition()
  const [liveMic, setLiveMic] = useState(false)
  const [micError, setMicError] = useState('')
  const [replyMode, setReplyMode] = useState<ReplyMode>('tts')
  const [log, setLog] = useState<{ heard: string; intent: string; reply: string } | null>(null)
  const [focus, setFocus] = useState<Visualizer | null>(null)

  // One animation loop: tick the engine, then every registered canvas draws.
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const f = audio.tick()
      for (const d of draws) d(f)
      const m = meters.current
      if (m.user) m.user.style.transform = `scaleX(${f.user})`
      if (m.assistant) m.assistant.style.transform = `scaleX(${f.assistant})`
      if (m.source) m.source.textContent = f.source === 'idle' ? 'idle · heartbeat' : f.source === 'user' ? 'you are speaking' : 'Hey Pantry is replying'
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [audio, draws])

  useEffect(() => () => audio.dispose(), [audio])

  const reply = (text: string) => {
    if (replyMode === 'tts') audio.speak(text)
    else audio.playWebAudioReply(Math.min(4, 0.8 + text.split(/\s+/).length * 0.22))
  }

  const handle = (heard: string) => {
    const intent = parseUtterance(heard)
    const text = replyFor(intent)
    setLog({ heard, intent: `${intent.name} (${Math.round(intent.confidence * 100)}%)`, reply: text })
    reply(text)
  }

  const openMic = async () => {
    try {
      await audio.startMic()
      setMicError('')
      return true
    } catch {
      setMicError('Microphone blocked. Use “Simulate my voice” instead, or allow the mic.')
      return false
    }
  }

  const speakCommand = async () => {
    if (mic.listening) return mic.cancel()
    audio.stopSpeaking()
    await openMic()
    mic.listen((t) => {
      if (!liveMic) audio.stopMic()
      handle(t)
    })
  }

  const toggleLiveMic = async () => {
    if (liveMic) {
      audio.stopMic()
      setLiveMic(false)
    } else if (await openMic()) setLiveMic(true)
  }

  const simulate = () => {
    audio.stopSpeaking()
    const heard = SAMPLE_UTTERANCES[(Math.random() * SAMPLE_UTTERANCES.length) | 0]
    audio.simulateUser(1.2 + heard.split(' ').length * 0.28)
    setLog({ heard: `${heard} (simulated)`, intent: '…', reply: '' })
    setTimeout(() => handle(heard), (1.5 + heard.split(' ').length * 0.28) * 1000)
  }

  const btn = 'border px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wide transition-colors'

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-[1400px] p-5">
        <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-widest text-fg-mute">Spike · not wired into the dashboard</p>
            <h1 className="text-xl font-semibold">Voice visualizers</h1>
            <p className="max-w-[640px] text-fg-dim">
              Six animations reacting to your voice (cyan/teal) and to Hey Pantry's spoken reply (violet/orange). At rest each one keeps a slow heartbeat so it still looks alive.
            </p>
          </div>
          <div className="w-[280px] space-y-1.5 font-mono text-[11px]">
            <Meter label="You" color="bg-cyan" ref={(el) => { meters.current.user = el }} />
            <Meter label="Reply" color="bg-violet" ref={(el) => { meters.current.assistant = el }} />
            <span ref={(el) => { meters.current.source = el }} className="block text-fg-mute">idle</span>
          </div>
        </header>

        <section className="mb-4 flex flex-wrap items-center gap-2 border border-line bg-ink-900 p-3">
          {mic.supported && (
            <button type="button" onClick={speakCommand} className={`${btn} border-cyan/60 bg-cyan/10 text-cyan hover:bg-cyan/20`}>
              {mic.listening ? 'Listening… (cancel)' : '🎙 Speak command'}
            </button>
          )}
          <button type="button" onClick={toggleLiveMic} className={`${btn} ${liveMic ? 'border-teal bg-teal/20 text-teal' : 'border-line-strong text-fg-dim hover:text-fg'}`}>
            Live mic {liveMic ? 'on' : 'off'}
          </button>
          <button type="button" onClick={simulate} className={`${btn} border-line-strong text-fg-dim hover:text-fg`}>Simulate my voice</button>
          <span className="mx-1 h-5 w-px bg-line" />
          <button type="button" onClick={() => reply('Okay. Next step: add the rice and stir fry for two minutes, then push it to the side of the pan.')} className={`${btn} border-violet/60 bg-violet/10 text-violet hover:bg-violet/20`}>
            Play a reply
          </button>
          <label className="flex items-center gap-1.5 font-mono text-[11px] text-fg-mute">
            Reply via
            <select value={replyMode} onChange={(e) => setReplyMode(e.target.value as ReplyMode)} className="border border-line-strong bg-ink-850 px-1.5 py-1 text-fg">
              <option value="tts">Browser TTS (word-boundary driven)</option>
              <option value="webaudio">Web Audio (real analyser)</option>
            </select>
          </label>
          <div role="status" className="basis-full font-mono text-[11px] text-fg-dim empty:hidden">
            {micError || mic.error}
          </div>
          {log && (
            <div className="basis-full font-mono text-[11px] text-fg-dim">
              <span className="text-cyan">heard</span> “{log.heard}” · <span className="text-fg-mute">{log.intent}</span>
              {log.reply && <> · <span className="text-violet">reply</span> “{log.reply}”</>}
            </div>
          )}
        </section>

        {(['circular', 'linear', 'organic'] as const).map((kind) => (
          <section key={kind} className="mb-5">
            <h2 className="mb-2 font-mono text-[11px] uppercase tracking-widest text-fg-mute">
              {kind === 'circular' ? 'Circular visualizers' : kind === 'linear' ? 'Linear EQ visualizers' : 'Living particles / neural'}
            </h2>
            <div className="grid gap-3 md:grid-cols-2">
              {VISUALIZERS.filter((v) => v.kind === kind).map((v) => (
                <Card key={v.id} viz={v} draws={draws} onExpand={() => setFocus(v)} />
              ))}
            </div>
          </section>
        ))}

        <p className="pb-6 text-[12px] text-fg-mute">
          Browser speech synthesis can't be measured by Web Audio, so TTS replies drive a synthetic formant spectrum timed by the voice's word boundaries. A reply that arrives as real audio (an <code>&lt;audio&gt;</code> element or buffer) goes through <code>VoiceAudio.connectAudioElement</code> and is analysed for real — “Web Audio” mode demonstrates that path.
        </p>
      </div>

      {focus && (
        <div className="fixed inset-0 z-10 flex flex-col bg-ink-950/95 p-5" onClick={() => setFocus(null)}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">{focus.name}</h2>
            <span className="font-mono text-[11px] text-fg-mute">click anywhere to close</span>
          </div>
          <VizCanvas create={focus.create} draws={draws} className="flex-1" />
        </div>
      )}
    </div>
  )
}

function Meter({ label, color, ref }: { label: string; color: string; ref: (el: HTMLDivElement | null) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-10 text-fg-mute">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden bg-ink-800">
        <div ref={ref} className={`h-full origin-left ${color}`} style={{ transform: 'scaleX(0)' }} />
      </div>
    </div>
  )
}

function Card({ viz, draws, onExpand }: { viz: Visualizer; draws: Set<(f: AudioFrame) => void>; onExpand: () => void }) {
  return (
    <article className="border border-line bg-ink-900">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <div>
          <h3 className="font-medium">{viz.name}</h3>
          <p className="text-[12px] text-fg-mute">{viz.blurb}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`border px-1.5 py-0.5 font-mono text-[10px] uppercase ${viz.style === 'gradient' ? 'border-violet/50 text-violet' : 'border-line-strong text-fg-dim'}`}>{viz.style}</span>
          <button type="button" onClick={onExpand} className="font-mono text-[11px] text-fg-mute hover:text-fg" aria-label={`Expand ${viz.name}`}>⤢</button>
        </div>
      </div>
      <VizCanvas create={viz.create} draws={draws} className="h-[300px]" />
    </article>
  )
}

function VizCanvas({ create, draws, className }: { create: () => Draw; draws: Set<(f: AudioFrame) => void>; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    const draw = create()
    let w = 0
    let h = 0
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    const fn = (f: AudioFrame) => {
      if (w > 0 && h > 0) draw(ctx, w, h, f)
    }
    draws.add(fn)
    return () => {
      draws.delete(fn)
      ro.disconnect()
    }
  }, [create, draws])
  return <canvas ref={ref} className={`block w-full ${className ?? ''}`} />
}
