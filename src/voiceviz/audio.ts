/**
 * Voice audio engine for the visualizer spike.
 *
 * One `tick()` per animation frame produces an `AudioFrame` that every
 * visualizer reads. Two sources feed it:
 *
 * - **user**: the microphone through an AnalyserNode (real spectrum), or a
 *   synthetic voice when "simulate" is used without a mic.
 * - **assistant**: the service's spoken reply. Browser speechSynthesis output
 *   cannot be routed into Web Audio, so while it speaks we synthesise a
 *   formant-shaped spectrum driven by its word-boundary events. Audio that the
 *   service plays as a real stream (an <audio> element or a Web Audio buffer)
 *   goes through `outAnalyser` and is measured for real.
 */

export const BANDS = 48
export const WAVE = 128

export type Source = 'idle' | 'user' | 'assistant'

export interface AudioFrame {
  /** Log-spaced spectrum, 70 Hz – 7 kHz, 0–1, attack/release smoothed. */
  bins: Float32Array
  /** Waveform, -1–1. */
  wave: Float32Array
  /** Overall loudness, 0–1. */
  level: number
  /** Loudness of the user's voice, 0–1. */
  user: number
  /** Loudness of the assistant's reply, 0–1. */
  assistant: number
  /** 0 = user colours, 1 = assistant colours. Eases between them. */
  mix: number
  /** Slow-moving "is anything happening" value, 0–1. */
  activity: number
  /** Pulse, 1 on a syllable onset or an idle heartbeat, decays to 0. */
  beat: number
  low: number
  mid: number
  high: number
  source: Source
  /** Seconds since the engine started. */
  t: number
  dt: number
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))

/** Smooth 1D value noise, roughly -1–1. */
export function noise1(x: number): number {
  const i = Math.floor(x)
  const f = x - i
  const h = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
    return (s - Math.floor(s)) * 2 - 1
  }
  const u = f * f * (3 - 2 * f)
  return h(i) * (1 - u) + h(i + 1) * u
}

/** Rough spoken duration of a reply, for when TTS gives no timing events. */
const estimateSeconds = (text: string) => Math.max(1.2, text.trim().split(/\s+/).length * 0.3)

const BAND_HZ = Array.from({ length: BANDS + 1 }, (_, i) => 70 * Math.pow(7000 / 70, i / BANDS))
const BAND_CENTER = BAND_HZ.slice(0, BANDS).map((lo, i) => Math.sqrt(lo * BAND_HZ[i + 1]))

/** A speaking-voice envelope: syllables at ~4–5 Hz, words, pauses. */
class SyntheticVoice {
  active = false
  until = 0
  wordPulse = 0
  seed = Math.random() * 100
  pitch = 140

  start(seconds: number, pitch: number, now: number) {
    this.active = true
    this.until = seconds > 0 ? now + seconds : Infinity
    this.pitch = pitch
    this.seed = Math.random() * 100
  }

  stop() {
    this.active = false
  }

  word() {
    this.wordPulse = 1
  }

  /** Returns current loudness and writes spectrum + waveform into the buffers. */
  render(t: number, dt: number, bins: Float32Array, wave: Float32Array): number {
    if (this.active && t > this.until) this.active = false
    this.wordPulse *= Math.exp(-dt * 5)
    if (!this.active) return 0
    const s = this.seed
    const syll = Math.pow(Math.max(0, Math.sin((t + s) * Math.PI * 4.3 + noise1(t * 1.7 + s) * 2)), 0.7)
    const phrase = clamp(0.6 + noise1(t * 0.9 + s * 3) * 0.9)
    const env = clamp((0.3 + 0.7 * syll) * (0.45 + 0.55 * phrase) * (0.85 + this.wordPulse * 0.4))
    const f0 = this.pitch * (1 + noise1(t * 2 + s) * 0.12)
    const f1 = 500 + noise1(t * 6 + s) * 250
    const f2 = 1500 + noise1(t * 5 + s * 2) * 700
    const f3 = 2800 + noise1(t * 3 + s * 5) * 300
    const formant = (hz: number, c: number, w: number) => Math.exp(-Math.pow(Math.log2(hz / c) / w, 2))
    for (let i = 0; i < BANDS; i++) {
      const hz = BAND_CENTER[i]
      const shape = 1.35 * Math.max(formant(hz, f1, 1.1), 0.85 * formant(hz, f2, 0.9), 0.55 * formant(hz, f3, 0.7), 0.45 * formant(hz, f0 * 2, 0.9))
      const sib = syll < 0.2 && hz > 3500 ? 0.35 * (1 - syll * 5) : 0
      const jitter = 0.85 + 0.3 * Math.abs(noise1(t * 23 + i * 1.3 + s))
      bins[i] = clamp((shape + sib) * env * jitter)
    }
    for (let i = 0; i < WAVE; i++) {
      const x = (i / WAVE) * 2 * Math.PI * 3
      wave[i] = env * 0.8 * (Math.sin(x + t * f0 * 0.05) * 0.6 + Math.sin(x * 2.7 + t * 9) * 0.3 + Math.sin(x * 6.1 - t * 13) * 0.15)
    }
    return env
  }
}

export class VoiceAudio {
  ctx: AudioContext | null = null
  micAnalyser: AnalyserNode | null = null
  outAnalyser: AnalyserNode | null = null
  micStream: MediaStream | null = null
  readonly frame: AudioFrame = {
    bins: new Float32Array(BANDS),
    wave: new Float32Array(WAVE),
    level: 0, user: 0, assistant: 0, mix: 0, activity: 0, beat: 0,
    low: 0, mid: 0, high: 0, source: 'idle', t: 0, dt: 0,
  }

  readonly simUser = new SyntheticVoice()
  readonly tts = new SyntheticVoice()
  ttsSpeaking = false
  private outPlaying = 0

  private byteBuf = new Uint8Array(1024)
  private floatBuf = new Float32Array(2048)
  private tmpBins = new Float32Array(BANDS)
  private tmpWave = new Float32Array(WAVE)
  private rawBins = new Float32Array(BANDS)
  private rawWave = new Float32Array(WAVE)
  private start = performance.now()
  private last = 0
  private lastBeat = -1
  private slowLevel = 0
  private heartPhase = 0

  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.outAnalyser = this.makeAnalyser(this.ctx)
      this.outAnalyser.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  private makeAnalyser(ctx: AudioContext): AnalyserNode {
    const a = ctx.createAnalyser()
    a.fftSize = 2048
    a.minDecibels = -90
    a.maxDecibels = -25
    a.smoothingTimeConstant = 0.55
    return a
  }

  get micOn() {
    return !!this.micStream
  }

  private micWanted = false
  private micPending: Promise<void> | null = null

  async startMic(): Promise<void> {
    this.micWanted = true
    if (this.micStream) return
    if (this.micPending) return this.micPending
    const ctx = this.ensureCtx()
    this.micPending = navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    }).then((stream) => {
      // Stopped while the permission prompt was open: release the mic at once.
      if (!this.micWanted) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.micStream = stream
      this.micAnalyser = this.makeAnalyser(ctx)
      ctx.createMediaStreamSource(stream).connect(this.micAnalyser)
    }).finally(() => {
      this.micPending = null
    })
    return this.micPending
  }

  stopMic() {
    this.micWanted = false
    this.micStream?.getTracks().forEach((t) => t.stop())
    this.micStream = null
    this.micAnalyser = null
  }

  simulateUser(seconds = 2.4) {
    this.simUser.start(seconds, 175, this.now())
  }

  /** Speak a reply with browser TTS; visuals follow its word boundaries. */
  speak(text: string, onEnd?: () => void) {
    if (!('speechSynthesis' in window)) {
      this.tts.start(estimateSeconds(text), 120, this.now())
      setTimeout(() => onEnd?.(), 1500)
      return
    }
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.rate = 1.02
    this.trackUtterance(u, text)
    if (onEnd) {
      u.addEventListener('end', () => onEnd())
      u.addEventListener('error', () => onEnd())
    }
    window.speechSynthesis.speak(u)
  }

  /**
   * Follow an utterance the app speaks itself, so the visuals react to the
   * reply. Uses listeners, so the caller's own onend/onerror stay intact.
   */
  trackUtterance(u: SpeechSynthesisUtterance, text: string) {
    let started = false
    let finished = false
    u.addEventListener('start', () => {
      started = true
      this.ttsSpeaking = true
      this.tts.start(0, 120, this.now())
    })
    u.addEventListener('boundary', () => this.tts.word())
    const done = () => {
      finished = true
      if (!started) return
      this.ttsSpeaking = false
      this.tts.stop()
    }
    u.addEventListener('end', done)
    u.addEventListener('error', done)
    // Some systems have no voice and never start; animate an estimated reply anyway.
    setTimeout(() => {
      if (!started && !finished) this.tts.start(estimateSeconds(text), 120, this.now())
    }, 700)
  }

  stopSpeaking() {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    this.ttsSpeaking = false
    this.tts.stop()
  }

  /**
   * Route a real audio element (e.g. a TTS mp3 from the backend) through the
   * output analyser so the visuals measure the actual reply audio.
   */
  connectAudioElement(el: HTMLMediaElement) {
    const ctx = this.ensureCtx()
    ctx.createMediaElementSource(el).connect(this.outAnalyser!)
  }

  /**
   * A synthetic "voice" reply rendered with Web Audio (buzz through formant
   * filters), measured by the real output analyser. Shows the real-audio path.
   */
  playWebAudioReply(seconds = 2.2) {
    const ctx = this.ensureCtx()
    const t0 = ctx.currentTime + 0.02
    const src = ctx.createOscillator()
    src.type = 'sawtooth'
    src.frequency.setValueAtTime(130, t0)
    const out = ctx.createGain()
    out.gain.setValueAtTime(0, t0)
    const formants = [700, 1200, 2600].map((f, i) => {
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(f, t0)
      bp.Q.value = 8 - i * 2
      src.connect(bp).connect(out)
      return bp
    })
    let t = t0
    while (t < t0 + seconds) {
      const syl = 0.12 + Math.random() * 0.14
      const gap = Math.random() < 0.2 ? 0.18 : 0.03
      out.gain.linearRampToValueAtTime(0.55 + Math.random() * 0.35, t + 0.03)
      out.gain.linearRampToValueAtTime(0.05, t + syl)
      src.frequency.linearRampToValueAtTime(110 + Math.random() * 60, t + syl)
      formants[0].frequency.linearRampToValueAtTime(350 + Math.random() * 500, t + syl)
      formants[1].frequency.linearRampToValueAtTime(900 + Math.random() * 1400, t + syl)
      t += syl + gap
    }
    out.gain.linearRampToValueAtTime(0, t + 0.05)
    out.connect(this.outAnalyser!)
    src.start(t0)
    src.stop(t + 0.1)
    this.outPlaying++
    src.onended = () => {
      this.outPlaying--
      out.disconnect()
    }
  }

  private now() {
    return (performance.now() - this.start) / 1000
  }

  /** Measure an analyser into rawBins/rawWave; returns RMS loudness 0–1. */
  private measure(a: AnalyserNode, bins: Float32Array, wave: Float32Array): number {
    const n = a.frequencyBinCount
    if (this.byteBuf.length !== n) this.byteBuf = new Uint8Array(n)
    if (this.floatBuf.length !== a.fftSize) this.floatBuf = new Float32Array(a.fftSize)
    a.getByteFrequencyData(this.byteBuf)
    a.getFloatTimeDomainData(this.floatBuf)
    const hzPerBin = a.context.sampleRate / a.fftSize
    for (let i = 0; i < BANDS; i++) {
      const lo = Math.max(1, Math.floor(BAND_HZ[i] / hzPerBin))
      const hi = Math.max(lo + 1, Math.ceil(BAND_HZ[i + 1] / hzPerBin))
      let sum = 0
      for (let b = lo; b < hi && b < n; b++) sum += this.byteBuf[b]
      const v = sum / (hi - lo) / 255
      // Gate the noise floor and tilt toward the treble, which speech underweights.
      bins[i] = clamp(((v - 0.22) / 0.78) * (1 + (i / BANDS) * 0.7))
    }
    let rms = 0
    for (let i = 0; i < this.floatBuf.length; i++) rms += this.floatBuf[i] * this.floatBuf[i]
    rms = Math.sqrt(rms / this.floatBuf.length)
    const step = this.floatBuf.length / WAVE
    for (let i = 0; i < WAVE; i++) wave[i] = clamp(this.floatBuf[Math.floor(i * step)] * 4, -1, 1)
    return clamp((rms - 0.006) * 9)
  }

  /** Advance one frame. Several canvases may call this per frame; only the first does work. */
  tick(): AudioFrame {
    const t = this.now()
    if (t - this.last < 0.004) return this.frame
    const dt = Math.min(0.1, Math.max(0.001, t - this.last || 1 / 60))
    this.last = t
    const f = this.frame
    const raw = this.rawBins
    const rawWave = this.rawWave
    raw.fill(0)
    rawWave.fill(0)

    const take = (level: number) => {
      for (let i = 0; i < BANDS; i++) raw[i] = Math.max(raw[i], this.tmpBins[i])
      for (let i = 0; i < WAVE; i++) if (Math.abs(this.tmpWave[i]) > Math.abs(rawWave[i])) rawWave[i] = this.tmpWave[i]
      return level
    }

    let user = 0
    let assistant = 0
    if (this.micAnalyser) {
      // Speakers bleed the reply into the mic; duck the mic while the assistant talks.
      const duck = this.ttsSpeaking || this.outPlaying > 0 ? 0.3 : 1
      const lvl = this.measure(this.micAnalyser, this.tmpBins, this.tmpWave) * duck
      for (let i = 0; i < BANDS; i++) this.tmpBins[i] *= duck
      user = Math.max(user, take(lvl))
    }
    this.tmpBins.fill(0)
    this.tmpWave.fill(0)
    user = Math.max(user, take(this.simUser.render(t, dt, this.tmpBins, this.tmpWave)))
    if (this.outAnalyser && this.outPlaying > 0) assistant = Math.max(assistant, take(this.measure(this.outAnalyser, this.tmpBins, this.tmpWave)))
    this.tmpBins.fill(0)
    this.tmpWave.fill(0)
    assistant = Math.max(assistant, take(this.tts.render(t, dt, this.tmpBins, this.tmpWave)))

    // Fast attack, slower release, so bars jump on onsets and fall gracefully.
    const att = 1 - Math.exp(-dt * 30)
    const rel = 1 - Math.exp(-dt * 7)
    for (let i = 0; i < BANDS; i++) {
      const k = raw[i] > f.bins[i] ? att : rel
      f.bins[i] += (raw[i] - f.bins[i]) * k
    }
    const wk = 1 - Math.exp(-dt * 25)
    for (let i = 0; i < WAVE; i++) f.wave[i] += (rawWave[i] - f.wave[i]) * wk

    const ease = (cur: number, target: number, up: number, down: number) => cur + (target - cur) * (1 - Math.exp(-dt * (target > cur ? up : down)))
    f.user = ease(f.user, user, 25, 6)
    f.assistant = ease(f.assistant, assistant, 25, 6)
    const level = Math.max(f.user, f.assistant)
    f.level = level
    f.activity = ease(f.activity, level > 0.06 ? 1 : 0, 4, 0.8)
    if (f.user > 0.05 || f.assistant > 0.05) f.mix = ease(f.mix, f.assistant > f.user ? 1 : 0, 3, 3)
    f.source = level < 0.05 ? 'idle' : f.assistant > f.user ? 'assistant' : 'user'

    let low = 0, mid = 0, high = 0
    for (let i = 0; i < BANDS; i++) {
      if (i < BANDS / 4) low += f.bins[i]
      else if (i < (BANDS * 3) / 4) mid += f.bins[i]
      else high += f.bins[i]
    }
    f.low = low / (BANDS / 4)
    f.mid = mid / (BANDS / 2)
    f.high = high / (BANDS / 4)

    // Beat: syllable onsets while sound is present, a slow lub-dub heartbeat at rest.
    f.beat *= Math.exp(-dt * 5.5)
    this.slowLevel = ease(this.slowLevel, level, 3, 3)
    if (level - this.slowLevel > 0.07 && t - this.lastBeat > 0.2) {
      this.lastBeat = t
      f.beat = Math.max(f.beat, clamp(0.55 + level * 0.6))
    }
    const bpm = 52 + f.activity * 40
    const before = this.heartPhase
    this.heartPhase = (this.heartPhase + (dt * bpm) / 60) % 1
    const crossed = (p: number) => (before < p && this.heartPhase >= p) || (before > this.heartPhase && (p > before || p <= this.heartPhase))
    const restScale = 1 - f.activity * 0.6
    if (crossed(0)) f.beat = Math.max(f.beat, 0.45 * restScale)
    if (crossed(0.16)) f.beat = Math.max(f.beat, 0.28 * restScale)

    f.t = t
    f.dt = dt
    return f
  }

  dispose() {
    this.stopMic()
    this.stopSpeaking()
    void this.ctx?.close()
    this.ctx = null
    this.outAnalyser = null
  }
}
