import { SwordSound } from "./sword"
import { normalizeAudio, readAudio, saveAudio, type AudioPreferences } from "./audio"

// The persistent audio.html frame is the sole AudioContext owner.
const sound = new SwordSound()
let preferences = readAudio()
let lastTurn = ""
let error = ""
let activation = 0
const publish = () =>
  window.parent.postMessage(
    {
      type: "recombat-audio-status",
      status: { ...preferences, unlocked: sound.isRunning, error },
    },
    location.origin,
  )
const configure = (next: AudioPreferences) => {
  preferences = normalizeAudio(next)
  saveAudio(preferences)
  sound.setVolume(preferences.volume)
  sound.mute(!preferences.enabled)
  publish()
}
sound.setVolume(preferences.volume)
sound.mute(!preferences.enabled)
sound.onStateChange = publish
window.addEventListener("message", event => {
  if (event.origin !== location.origin || event.source !== window.parent) return
  const message = event.data
  if (message?.type === "configure" && message.preferences) {
    configure(message.preferences)
    if (preferences.enabled && message.activate) {
      const attempt = ++activation
      error = ""
      void sound
        .enable()
        .then(() => {
          if (attempt === activation) publish()
        })
        .catch(cause => {
          if (attempt !== activation) return
          error = cause instanceof Error ? cause.message : "Браузер не разрешил звук."
          publish()
        })
    } else if (!preferences.enabled) activation++
  } else if (message?.type === "turn") {
    const data = message.data as { scene?: unknown; turn?: unknown; cue?: unknown }
    if (!data || typeof data.scene !== "string" || typeof data.turn !== "string") return
    const key = JSON.stringify([data.scene, data.turn])
    if (key === lastTurn) return
    lastTurn = key
    if (preferences.enabled) sound.play(data.cue === "start" ? "start" : "turn")
  } else if (message?.type === "preview" && preferences.enabled) {
    sound.play(message.cue === "start" ? "start" : "turn")
  }
})
window.addEventListener(
  "pagehide",
  () => {
    void sound.destroy()
  },
  { once: true },
)
window.parent.postMessage({ type: "recombat-audio-ready" }, location.origin)
