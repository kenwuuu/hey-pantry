import { VoiceAudio } from './audio'

/**
 * The dashboard's shared voice audio engine. Speech recognition opens its mic
 * while listening, spoken replies register their utterances, and the projector
 * overlay reads frames from it.
 */
export const voiceAudio = new VoiceAudio()
