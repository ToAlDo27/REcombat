import { useEffect, useState } from "react"
import OBR from "@owlbear-rodeo/sdk"
import {
  AUDIO_CONTROL,
  AUDIO_STATUS,
  readAudio,
  saveAudio,
  type AudioStatus,
} from "./audio"
import "./audio-controls.css"

export function AudioControls() {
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
  const configure = (enabled: boolean, volume: number) => {
    const next = { enabled, volume }
    saveAudio(next)
    setStatus(current => ({ ...current, ...next }))
    // Send synchronously from the click handler so Chrome retains its transient activation.
    void OBR.broadcast.sendMessage(
      AUDIO_CONTROL,
      { command: "configure", ...next },
      { destination: "LOCAL" },
    )
  }
  const preview = (cue: "start" | "turn") => {
    void OBR.broadcast.sendMessage(
      AUDIO_CONTROL,
      { command: "preview", cue },
      { destination: "LOCAL" },
    )
  }
  const playing = status.enabled && status.unlocked
  return (
    <section className="audio-controls-box" aria-label="Звуки боя">
      <div className="audio-topline">
        <strong>
          Звуки боя <small>· только у вас</small>
        </strong>
        <button
          className="quiet"
          disabled={!status.ready}
          onClick={() => configure(!playing, status.volume)}
        >
          {playing ? "Выключить звук" : "Включить звук"}
        </button>
        {status.enabled && !status.unlocked && status.ready && (
          <button className="quiet" onClick={() => configure(false, status.volume)}>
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
          onChange={event => configure(status.enabled, Number(event.target.value))}
        />
      </label>
      <div className="audio-previews" aria-label="Прослушать сигналы">
        <button className="quiet" disabled={!playing} onClick={() => preview("start")}>
          ▶ Начало боя
        </button>
        <button className="quiet" disabled={!playing} onClick={() => preview("turn")}>
          ▶ Смена хода
        </button>
      </div>
      {status.error && status.enabled && !status.unlocked && (
        <p role="alert">{status.error}</p>
      )}
    </section>
  )
}
