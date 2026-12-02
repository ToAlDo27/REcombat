import OBR from "@owlbear-rodeo/sdk"
import { store } from "./store"
import { createOverlayRenderer } from "./overlays"
import { startAudioService } from "./audioService"
import { startTokenContextMenus } from "./contextMenu"

if (OBR.isAvailable) {
  let stopMenus: (() => void) | undefined
  let stopped = false
  let audio: ReturnType<typeof startAudioService> | undefined
  OBR.onReady(() => {
    if (stopped) return
    stopMenus = startTokenContextMenus(store)
    audio = startAudioService()
  })
  const overlays = createOverlayRenderer()
  let previousScene = ""
  let previousTurn = ""
  let previousActive = false
  let initialized = false
  const stop = store.start()
  const update = () => {
    const snapshot = store.getSnapshot()
    overlays.render(snapshot)
    if (!snapshot.ready) {
      initialized = false
      return
    }
    const turn = JSON.stringify([
      snapshot.turn.active,
      snapshot.turn.combatantId,
      snapshot.turn.round,
    ])
    if (!initialized || previousScene !== snapshot.sceneKey) {
      previousScene = snapshot.sceneKey
      previousTurn = turn
      previousActive = snapshot.turn.active
      initialized = true
      return
    }
    if (previousTurn !== turn) {
      previousTurn = turn
      const cue = previousActive ? "turn" : "start"
      previousActive = snapshot.turn.active
      if (snapshot.turn.active && snapshot.settings.sound)
        audio?.play({
          scene: snapshot.sceneKey,
          turn: JSON.stringify([turn, snapshot.turn.eventId]),
          cue,
        })
    }
  }
  const unsubscribe = store.subscribe(update)
  window.addEventListener(
    "pagehide",
    () => {
      stopped = true
      stopMenus?.()
      audio?.destroy()
      unsubscribe()
      stop()
      void overlays.destroy()
    },
    { once: true },
  )
}
