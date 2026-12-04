import OBR from "@owlbear-rodeo/sdk"
import { AUDIO_CONTROL, AUDIO_STATUS, readAudio, type AudioStatus } from "./audio"

/** Persistent child of Owlbear's background frame, not a map popover. */
export function startAudioService(clash = false) {
  const frame = document.createElement("iframe")
  frame.hidden = true
  frame.name = "recombat-audio"
  frame.allow = "autoplay"
  frame.src = new URL(
    clash ? "audio.html?source=clash" : "audio.html",
    document.baseURI,
  ).href
  let ready = false
  let status: AudioStatus = { ...readAudio(), ready: false, unlocked: false }
  const send = (data: unknown) => frame.contentWindow?.postMessage(data, location.origin)
  const publish = () => {
    void OBR.broadcast
      .sendMessage(AUDIO_STATUS, status, { destination: "LOCAL" })
      .catch(() => undefined)
  }
  const receive = (event: MessageEvent) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return
    if (event.data?.type === "recombat-audio-ready") {
      ready = true
      status = { ...readAudio(), ready: true, unlocked: false }
      send({ type: "configure", preferences: status, activate: status.enabled })
      publish()
    } else if (event.data?.type === "recombat-audio-status") {
      status = { ...event.data.status, ready: true }
      publish()
    }
  }
  window.addEventListener("message", receive)
  document.body.append(frame)
  const unsubscribe = OBR.broadcast.onMessage(AUDIO_CONTROL, event => {
    const data = event.data as {
      command?: string
      enabled?: boolean
      volume?: number
      showRound?: boolean
    }
    if (!data || typeof data !== "object") return
    if (data.command === "status") {
      publish()
    } else if (data.command === "configure" && typeof data.enabled === "boolean") {
      status = {
        ...status,
        enabled: data.enabled,
        volume: typeof data.volume === "number" ? data.volume : status.volume,
        showRound:
          typeof data.showRound === "boolean" ? data.showRound : status.showRound,
      }
      if (ready)
        send({
          type: "configure",
          preferences: status,
          activate: data.enabled && !status.unlocked,
        })
      publish()
    }
  })
  return {
    getStatus() {
      return status
    },
    play(data: { scene: string; turn: string; cue: string }) {
      if (ready) send({ type: "turn", data })
    },
    destroy() {
      unsubscribe()
      window.removeEventListener("message", receive)
      frame.remove()
    },
  }
}
