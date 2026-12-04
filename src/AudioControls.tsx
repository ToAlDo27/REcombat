import { useEffect, useState } from "react"
import OBR from "@owlbear-rodeo/sdk"
import {
  AUDIO_CONTROL,
  AUDIO_STATUS,
  normalizeAudio,
  readAudio,
  saveAudio,
  type AudioPreferences,
  type AudioStatus,
} from "./audio"
import "./audio-controls.css"

export function AudioControls({
  roomSound,
  canControlRoom,
  onRoomSoundChange,
  showRoundOption = false,
}: {
  roomSound?: boolean
  canControlRoom?: boolean
  onRoomSoundChange?: (enabled: boolean) => void
  showRoundOption?: boolean
} = {}) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<AudioStatus>(() => ({
    ...readAudio(),
    ready: false,
    unlocked: false,
  }))
  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | undefined
    OBR.onReady(() => {
      if (!active) return
      unsubscribe = OBR.broadcast.onMessage(AUDIO_STATUS, event => {
        const value = event.data as AudioStatus
        if (value && typeof value.enabled === "boolean") setStatus(value)
      })
      void OBR.broadcast.sendMessage(
        AUDIO_CONTROL,
        { command: "status" },
        { destination: "LOCAL" },
      )
    })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])
  const configure = (patch: Partial<AudioPreferences>) => {
    const next = normalizeAudio({ ...status, ...patch })
    saveAudio(next)
    setStatus(current => ({ ...current, ...next }))
    // Send synchronously from the click handler so Chrome retains its transient activation.
    void OBR.broadcast.sendMessage(
      AUDIO_CONTROL,
      { command: "configure", ...next },
      { destination: "LOCAL" },
    )
  }
  const playing = status.enabled && status.unlocked
  return (
    <div className="audio-settings">
      <button
        type="button"
        className="audio-settings-trigger"
        aria-expanded={open}
        aria-controls="audio-settings"
        onClick={() => setOpen(!open)}
      >
        Параметры звука{" "}
        {status.ready && status.enabled && !status.unlocked
          ? "· требуется включение"
          : ""}
      </button>
      {open && (
        <section
          id="audio-settings"
          className="audio-controls-box"
          aria-label="Звуки боя"
        >
          <div className="audio-topline">
            <strong>
              Звуки боя <small>· только у вас</small>
            </strong>
            <button
              className="quiet"
              disabled={!status.ready}
              onClick={() => configure({ enabled: !playing })}
            >
              {playing ? "Выключить звук" : "Включить звук"}
            </button>
            {status.enabled && !status.unlocked && status.ready && (
              <button className="quiet" onClick={() => configure({ enabled: false })}>
                Выключить звук
              </button>
            )}
          </div>
          <label className="audio-volume">
            Громкость
            <input
              aria-label="Громкость звуков боя"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={status.volume}
              disabled={!status.ready}
              onChange={event => configure({ volume: Number(event.target.value) })}
            />
          </label>
          {showRoundOption && (
            <label className="audio-check">
              <input
                type="checkbox"
                checked={status.showRound}
                disabled={!status.ready}
                onChange={event => configure({ showRound: event.target.checked })}
              />
              Показывать смену раунда на столе
            </label>
          )}
          {roomSound !== undefined && onRoomSoundChange && (
            <label className="audio-check">
              <input
                type="checkbox"
                checked={roomSound}
                disabled={!canControlRoom}
                onChange={event => onRoomSoundChange(event.target.checked)}
              />
              Разрешить звуки для всей комнаты
            </label>
          )}
          <p className="audio-hint">
            Общая громкость для начала боя, смены хода и нового раунда.
          </p>
          {status.error && status.enabled && !status.unlocked && (
            <p role="alert">{status.error}</p>
          )}
        </section>
      )}
    </div>
  )
}
