import { useRef } from "react"
import { store } from "./store"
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

export function RoomMode({
  snapshot,
  perform,
}: {
  snapshot: Snapshot
  perform: (task: Promise<unknown>) => void
}) {
  const panel = useRef<HTMLDialogElement>(null)
  const { actor, settings, party } = snapshot
  const gm = actor?.role === "GM"
  if (!actor || (!gm && !settings.gmMode)) return null
  return (
    <>
      <button
        type="button"
        className="room-trigger"
        aria-haspopup="dialog"
        aria-label={settings.gmMode ? "Игроки и режим боя" : "Компактный бой"}
        onClick={() => panel.current?.showModal()}
      >
        {settings.gmMode ? <PlayerName actor={actor} self /> : "Компактный бой"}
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
          Только мастер Owlbear решает, кому показывать ХП и КЗ. Игроки всегда видят
          показатели своих персонажей.
        </p>
        <div className="room-users">
          <PlayerName actor={actor} self />
          {party
            .filter(p => p.connectionId !== actor.connectionId)
            .map(p => (
              <PlayerName key={p.connectionId} actor={p} self={false} />
            ))}
        </div>
        {gm && (
          <>
            <p>
              {settings.gmMode
                ? "В общем регистре вернутся прежние права на редактирование. Выбранная мастером видимость ХП и КЗ сохранится."
                : "В компактном режиме боем управляет только мастер. Вернуться к общему регистру можно через кнопку с вашим именем."}
            </p>
            <button
              type="button"
              className="primary"
              onClick={() => {
                panel.current?.close()
                perform(
                  store.dispatch({
                    kind: "settings",
                    patch: { gmMode: !settings.gmMode },
                  }),
                )
              }}
            >
              {settings.gmMode
                ? "Вернуться к общему регистру"
                : "Включить компактный бой"}
            </button>
          </>
        )}
      </dialog>
    </>
  )
}
