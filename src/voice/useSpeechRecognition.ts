import { useEffect, useRef, useState } from 'react'
import { voiceAudio } from '../voiceviz/voiceAudio'

interface RecognitionAlternative {
  transcript: string
  confidence: number
}

interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { resultIndex?: number; results: ArrayLike<{ 0: RecognitionAlternative; isFinal: boolean }> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}

type RecognitionConstructor = new () => Recognition
type SpeechWindow = Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor }

const errors: Record<string, string> = {
  'not-allowed': 'Allow microphone access in your browser to speak a command.',
  'service-not-allowed': 'The browser blocked speech recognition. You can type the command below.',
  'audio-capture': 'The browser couldn’t access a microphone.',
  'no-speech': 'I didn’t hear a command. Try again.',
  network: 'Couldn’t reach the browser’s speech recognition service. You can type the command below.',
}

export function useSpeechRecognition() {
  const browser = typeof window === 'undefined' ? undefined : window as SpeechWindow
  const SpeechRecognition = browser?.SpeechRecognition ?? browser?.webkitSpeechRecognition
  const active = useRef<Recognition | null>(null)
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => {
    const recognition = active.current
    active.current = null
    recognition?.abort()
  }, [])

  // Measure the mic while listening, so the voice visuals react to the speaker.
  useEffect(() => {
    if (!listening) return
    voiceAudio.startMic().catch(() => {
      // Visuals are optional; recognition works without the level meter.
    })
    return () => voiceAudio.stopMic()
  }, [listening])

  function cancel() {
    const recognition = active.current
    active.current = null
    recognition?.abort()
    setListening(false)
  }

  function listen(onTranscript: (transcript: string, confidence?: number) => void, continuous = false) {
    if (!SpeechRecognition || active.current) return
    try {
      const recognition = new SpeechRecognition()
      active.current = recognition
      recognition.lang = 'en-US'
      recognition.continuous = continuous
      recognition.interimResults = false
      let result: RecognitionAlternative | undefined
      recognition.onresult = ({ results, resultIndex }) => {
        if (active.current !== recognition) return
        if (continuous) {
          for (const entry of Array.from(results).slice(resultIndex ?? 0)) {
            if (entry.isFinal && entry[0].transcript.trim()) onTranscript(entry[0].transcript, entry[0].confidence || undefined)
          }
          return
        }
        result = Array.from(results).find((entry) => entry.isFinal)?.[0]
      }
      recognition.onerror = ({ error: reason }) => {
        if (active.current !== recognition) return
        if (continuous && reason === 'no-speech') return
        active.current = null
        setListening(false)
        setError(errors[reason] ?? 'Speech recognition couldn’t finish. Try again or type the command below.')
      }
      recognition.onend = () => {
        if (active.current !== recognition) return
        if (continuous) {
          window.setTimeout(() => {
            if (active.current !== recognition) return
            try { recognition.start() } catch {
              active.current = null
              setListening(false)
              setError('Voice control stopped. Enable it again to scan hands-free.')
            }
          }, 250)
          return
        }
        active.current = null
        setListening(false)
        if (result?.transcript.trim()) onTranscript(result.transcript, result.confidence || undefined)
        else setError(errors['no-speech'])
      }
      setError('')
      setListening(true)
      recognition.start()
    } catch {
      active.current = null
      setListening(false)
      setError('Couldn’t start speech recognition. You can type the command below.')
    }
  }

  return { supported: !!SpeechRecognition, listening, error, listen, cancel }
}
