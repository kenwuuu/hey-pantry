import { useEffect, useState } from 'react'
import { voiceAudio } from '../voiceviz/voiceAudio'

/**
 * The voice visual reacts to the person as well as the kitchen, for the whole demo. Level only: nothing
 * is recognised, recorded or sent anywhere. The mic is muted while the kitchen talks, so its speakers
 * can't drive it. Returns a message for the operator when it isn't working.
 */
export function useLiveMic(): string {
  const [failed, setFailed] = useState(false)
  const [suspended, setSuspended] = useState(false)

  useEffect(() => {
    let cancelled = false
    voiceAudio.startMic().catch(() => {
      if (!cancelled) setFailed(true)
    })
    const gate = setInterval(() => {
      const kitchenTalking = voiceAudio.ttsSpeaking || voiceAudio['outPlaying'] > 0
      voiceAudio.micStream?.getAudioTracks().forEach((track) => { track.enabled = !kitchenTalking })
      // Browsers can hold audio until the page is clicked; carry on as soon as they allow it.
      const held = voiceAudio.ctx?.state === 'suspended'
      if (held && navigator.userActivation?.hasBeenActive) void voiceAudio.ctx?.resume()
      setSuspended(held)
    }, 50)
    return () => {
      cancelled = true
      clearInterval(gate)
      voiceAudio.stopMic()
    }
  }, [])

  if (failed) return 'Could not use the microphone. Allow it for this page in the browser, then reload.'
  return suspended ? 'Click anywhere on this page to start the microphone' : ''
}
