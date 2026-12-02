import OBR from "@owlbear-rodeo/sdk"
import { createClashBadges } from "./clashBadges"
import { watchClash, emptyView } from "./clashScene"
import { listenForEdits } from "./clashEdits"
import { startAudioService } from "./audioService"

if (OBR.isAvailable) {
  const badges = createClashBadges()
  let current = emptyView
  let unlisten: (() => void) | undefined
  let audio: ReturnType<typeof startAudioService> | undefined
  OBR.onReady(() => {
    unlisten = listenForEdits(() => current)
    audio = startAudioService(true)
  })
  let scene = "",
    previous = ""
  const stop = watchClash(view => {
    current = view
    badges.render(view)
    const position = JSON.stringify([view.round, view.turnIndex])
    if (view.activeId && scene === view.sceneKey && previous !== position)
      audio?.play({ scene: view.sceneKey, turn: position, cue: "turn" })
    scene = view.sceneKey
    previous = position
  })
  window.addEventListener(
    "pagehide",
    () => {
      stop()
      unlisten?.()
      audio?.destroy()
      void badges.destroy()
    },
    { once: true },
  )
}
