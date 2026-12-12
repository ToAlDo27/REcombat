import OBR from "@owlbear-rodeo/sdk"
import { store } from "./store"
import { createOverlayRenderer } from "./overlays"
import { startAudioService } from "./audioService"
import { startTokenContextMenus } from "./contextMenu"
import { createRoundAnnouncer } from "./roundAnnouncer"
import { AUDIO_CONTROL, readAudio } from "./audio"
import { startConditionHover } from "./conditionHover"
import { startLssCharacterService } from "./lssCharacterService"
import { startLssInventory } from "./lssInventory"

if (OBR.isAvailable) {
  let stopMenus: (() => void) | undefined
  let stopped = false
  let audio: ReturnType<typeof startAudioService> | undefined
  let stopAudioControls: (() => void) | undefined
  let stopConditionHover: (() => void) | undefined
  let stopLss: (() => void) | undefined
  let stopInventory: (() => void) | undefined
  const announcer = createRoundAnnouncer()
  OBR.onReady(() => {
    if (stopped) return
    stopMenus = startTokenContextMenus(store)
    stopLss = startLssCharacterService(store)
    stopInventory = startLssInventory(store)
    void startConditionHover()
      .then(stopHover => {
        if (stopped) stopHover()
        else stopConditionHover = stopHover
      })
      .catch(error =>
        console.warn("REcombat: не удалось включить подсказки состояний", error),
      )
    audio = startAudioService()
    stopAudioControls = OBR.broadcast.onMessage(AUDIO_CONTROL, event => {
      const data = event.data as { command?: string; showRound?: boolean }
      if (data?.command === "configure" && data.showRound === false) announcer.clear()
    })
  })
  const overlays = createOverlayRenderer()
  let previousScene = ""
  let previousTurn = ""
  let previousActive = false
  let previousRound = 1
  let initialized = false
  const stop = store.start()
  const update = () => {
    const snapshot = store.getSnapshot()
    overlays.render(snapshot)
    if (!snapshot.ready) {
      if (initialized) announcer.clear()
      initialized = false
      return
    }
    // Effects follow confirmed journal events, not optimistic edits that can fail.
    if (snapshot.pending) return
    const turn = JSON.stringify([
      snapshot.turn.active,
      snapshot.turn.combatantId,
      snapshot.turn.round,
    ])
    if (!initialized || previousScene !== snapshot.sceneKey) {
      previousScene = snapshot.sceneKey
      previousTurn = turn
      previousActive = snapshot.turn.active
      previousRound = snapshot.turn.round
      initialized = true
      return
    }
    if (previousTurn !== turn) {
      previousTurn = turn
      const started = !previousActive && snapshot.turn.active
      const changedRound =
        previousActive && snapshot.turn.active && snapshot.turn.round !== previousRound
      const forwardRound = changedRound && snapshot.turn.round > previousRound
      const cue = started ? "start" : forwardRound ? "round" : "turn"
      const preferences = audio?.getStatus() ?? readAudio()
      if ((started || changedRound) && preferences.showRound)
        announcer.show(
          started ? snapshot.turn.round : previousRound,
          snapshot.turn.round,
          forwardRound &&
            preferences.enabled &&
            preferences.volume > 0 &&
            snapshot.settings.sound &&
            !!audio?.getStatus().unlocked,
          started,
        )
      previousActive = snapshot.turn.active
      previousRound = snapshot.turn.round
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
      stopLss?.()
      stopInventory?.()
      stopConditionHover?.()
      audio?.destroy()
      stopAudioControls?.()
      announcer.destroy()
      unsubscribe()
      stop()
      void overlays.destroy()
    },
    { once: true },
  )
}
