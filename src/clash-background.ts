import OBR from "@owlbear-rodeo/sdk"
import { createClashBadges } from "./clashBadges"
import { watchClash, emptyView } from "./clashScene"
import { listenForEdits } from "./clashEdits"
import { AUDIO_TURN, openAudioPlayer, readAudio } from "./audio"

if (OBR.isAvailable) {
  const badges = createClashBadges()
  let current = emptyView
  let unlisten: (() => void) | undefined
  OBR.onReady(() => {
    unlisten = listenForEdits(() => current)
    if (readAudio().enabled) void openAudioPlayer().catch(() => undefined)
  })
  let scene = "",
    previous = ""
  const stop = watchClash(view => {
    current = view
    badges.render(view)
    const position = JSON.stringify([view.round, view.turnIndex])
    if (view.activeId && scene === view.sceneKey && previous !== position)
      void OBR.broadcast
        .sendMessage(
          AUDIO_TURN,
          { scene: view.sceneKey, turn: position },
          { destination: "LOCAL" },
        )
        .catch(() => undefined)
    scene = view.sceneKey
    previous = position
  })
  window.addEventListener(
    "pagehide",
    () => {
      stop()
      unlisten?.()
      void badges.destroy()
    },
    { once: true },
  )
}
