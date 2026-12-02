import OBR from "@owlbear-rodeo/sdk"
import { store } from "./store"
import { createOverlayRenderer } from "./overlays"
import { AUDIO_TURN, openAudioPlayer, readAudio } from "./audio"
import { startTokenContextMenus } from "./contextMenu"

if (OBR.isAvailable) {
  let stopMenus: (() => void) | undefined
  let stopped = false
  OBR.onReady(() => {
    if (stopped) return
    stopMenus = startTokenContextMenus(store)
    if (readAudio().enabled) void openAudioPlayer().catch(() => undefined)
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
      // User activation belongs to the visible audio iframe. This background
      // only relays turn changes, so opening the action cannot double playback.
      if (snapshot.turn.active && snapshot.settings.sound)
        void OBR.broadcast
          .sendMessage(
            AUDIO_TURN,
            {
              scene: snapshot.sceneKey,
              turn: JSON.stringify([turn, snapshot.turn.eventId]),
              cue,
            },
            { destination: "LOCAL" },
          )
          .catch(() => undefined)
    }
  }
  const unsubscribe = store.subscribe(update)
  window.addEventListener(
    "pagehide",
    () => {
      stopped = true
      stopMenus?.()
      unsubscribe()
      stop()
      void overlays.destroy()
    },
    { once: true },
  )
}
