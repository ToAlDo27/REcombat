import { PREFIX } from "./types"

const clashAudio =
  typeof location !== "undefined" &&
  (/\/clash(?:-background)?\.html$/.test(location.pathname) ||
    new URLSearchParams(location.search).get("source") === "clash")
const scope = clashAudio ? PREFIX + "/clash" : PREFIX
export const AUDIO_KEY = `${scope}/audio-preferences`
export const AUDIO_CONTROL = `${scope}/audio-control`
export const AUDIO_STATUS = `${scope}/audio-status`
export interface AudioPreferences {
  enabled: boolean
  volume: number
  showRound: boolean
}
export interface AudioStatus extends AudioPreferences {
  ready: boolean
  unlocked: boolean
  error?: string
}

export function normalizeAudio(value: Partial<AudioPreferences>): AudioPreferences {
  return {
    enabled: value.enabled !== false,
    showRound: value.showRound !== false,
    volume:
      typeof value.volume === "number" && Number.isFinite(value.volume)
        ? Math.max(0, Math.min(1, value.volume))
        : 0.45,
  }
}
export function readAudio(): AudioPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(AUDIO_KEY) ?? "{}")
    return normalizeAudio(value && typeof value === "object" ? value : {})
  } catch {
    return { enabled: true, volume: 0.45, showRound: true }
  }
}
export function saveAudio(value: AudioPreferences) {
  try {
    localStorage.setItem(AUDIO_KEY, JSON.stringify(normalizeAudio(value)))
  } catch {
    // Playback still works when the browser blocks persistent storage.
  }
}
