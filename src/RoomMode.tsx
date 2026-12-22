import { useRef } from "react"
import type { Actor, Snapshot } from "./types"

function PlayerName({ actor, self }: { actor: Actor; self: boolean }) {
  return (
    <span className="room-user">
      <i style={{ backgroundColor: actor.color }} />
      <b title={actor.name}>{actor.name}</b>
      {self && <span>(вы)</span>}
      {actor.role === "GM" && <span className="room-gm">GM</span>}
    </span>
  )
}

export function RoomMode({ snapshot }: { snapshot: Snapshot }) {
  const panel = useRef<HTMLDialogElement>(null)
  const { actor, party } = snapshot
  if (!actor) return null
  return (
    <>
      <button
        type="button"
        className="room-trigger"
        aria-haspopup="dialog"
        aria-label="Игроки и режим боя"
        onClick={() => panel.current?.showModal()}
      >
        <PlayerName actor={actor} self />
        <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <dialog className="room-dialog" ref={panel} aria-labelledby="room-title">
        <form method="dialog">
          <h2 id="room-title">Компактный бой</h2>
          <button aria-label="Закрыть" className="quiet">
            ×
          </button>
        </form>
        <p>
          Мастер управляет ходами, составом боя и видимостью показателей. Игроки могут
          применять урон и лечение к видимым участникам.
        </p>
        <div className="room-users">
          <PlayerName actor={actor} self />
          {party
            .filter(p => p.connectionId !== actor.connectionId)
            .map(p => (
              <PlayerName key={p.connectionId} actor={p} self={false} />
            ))}
        </div>
      </dialog>
    </>
  )
}
