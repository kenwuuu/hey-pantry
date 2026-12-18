import { voiceAudio } from '../voiceviz/voiceAudio'
import { BEATS } from './script'

const clips = new Map<string, HTMLAudioElement>()
let playing: HTMLAudioElement | null = null
/** Changes on every start and stop, to tell a stale `play()` failure from a current one. */
let run = 0

/** Fetch every clip up front, so a line starts the moment its button is clicked. */
export function preloadRecordings() {
  for (const { recording } of BEATS) {
    if (!recording || clips.has(recording)) continue
    const clip = new Audio(recording)
    clip.preload = 'auto'
    clip.addEventListener('ended', () => {
      if (playing === clip) stopRecording()
    })
    clips.set(recording, clip)
  }
}

// The voice visual only listens to connected audio while this count is above zero. The app has no
// public way to set it for a file, so reach in rather than change shared code for a temporary demo.
const measure = (change: 1 | -1) => { voiceAudio['outPlaying'] += change }

export function stopRecording() {
  if (!playing) return
  run++
  playing.pause()
  playing = null
  measure(-1)
}

const connected = new WeakSet<HTMLAudioElement>()

export function playRecording(src: string) {
  stopRecording()
  preloadRecordings()
  const clip = clips.get(src)
  if (!clip) return
  if (!connected.has(clip)) {
    voiceAudio.connectAudioElement(clip)
    connected.add(clip)
  }
  clip.currentTime = 0
  playing = clip
  const started = ++run
  measure(1)
  clip.play().catch((error: unknown) => {
    if (started !== run) return // stopped by the next beat before it could start
    stopRecording()
    console.error('Potluck demo: could not play the recorded line.', error)
  })
}
