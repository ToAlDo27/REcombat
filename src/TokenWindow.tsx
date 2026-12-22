import { useEffect, useState, useSyncExternalStore } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { store } from "./store"
import { tokenView, type TokenView } from "./tokenView"
import { TokenInfo } from "./TokenInfo"
import TokenEditor from "./TokenEditor"
import { TOKEN_WINDOW_ID } from "./tokenWindowApi"
import { LssSheetWindow } from "./LssSheetWindow"
import { openConditionWindow } from "./conditionWindowApi"
import { LssBindingWindow } from "./LssBindingWindow"
import { LssPauseNotice } from "./LssPauseNotice"
import type { Snapshot } from "./types"
import "./conditions.css"
import "./token-info.css"

const query = new URLSearchParams(location.search)
const tokenId = query.get("token") ?? ""
const close = () => void OBR.modal.close(TOKEN_WINDOW_ID).catch(() => undefined)

export function TokenWindow() {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  useEffect(() => store.start(), [])
  if (query.get("tab") === "sheet")
    return (
      <LssSheetWindow
        snapshot={snapshot}
        tokenId={tokenId}
        combatantId={query.get("combatant") ?? ""}
      />
    )
  if (query.get("tab") === "lss")
    return <LssBindingWindow snapshot={snapshot} tokenId={tokenId} close={close} />

  const view = tokenView(snapshot, tokenId)
  return (
    <main
      className="token-page"
      onClick={event => {
        if (event.target === event.currentTarget) close()
      }}
    >
      {view ? (
        <TokenDetails
          key={JSON.stringify([
            snapshot.sceneKey,
            snapshot.actor?.id,
            view.gm,
            view.item.id,
          ])}
          snapshot={snapshot}
          view={view}
        />
      ) : (
        <div className="token-fallback">
          <p role="status">
            {!OBR.isAvailable
              ? "Откройте это окно через меню токена в Owlbear Rodeo."
              : snapshot.error ||
                (!snapshot.ready || snapshot.loading || !snapshot.actor
                  ? "Загружаем данные токена…"
                  : "Токен удалён или недоступен в текущей сцене.")}
          </p>
          <button
            type="button"
            className="quiet"
            aria-label="Закрыть окно токена"
            onClick={close}
          >
            ×
          </button>
        </div>
      )}
    </main>
  )
}

function TokenDetails({ snapshot, view }: { snapshot: Snapshot; view: TokenView }) {
  const { item, profile, combatant, gm } = view
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [remove, setRemove] = useState(false)
  const perform = async (task: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await task()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить изменение.")
    } finally {
      setBusy(false)
    }
  }

  if (!gm || !editing)
    return (
      <>
        <TokenInfo
          view={view}
          close={close}
          busy={busy}
          edit={() => setEditing(true)}
          conditions={() =>
            void perform(async () => {
              await openConditionWindow({ tokenId })
              await OBR.modal.close(TOKEN_WINDOW_ID)
            })
          }
        />
        {gm && error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </>
    )
  return (
    <div className="token-window">
      <header className="brand">
        <button
          type="button"
          className="quiet"
          onClick={() => {
            setEditing(false)
            setRemove(false)
            setError("")
          }}
        >
          ← К персонажу
        </button>
        <button
          type="button"
          className="quiet"
          aria-label="Закрыть окно токена"
          onClick={close}
        >
          ×
        </button>
      </header>
      {(error || snapshot.error) && (
        <p className="error" role="alert">
          {error || snapshot.error}
        </p>
      )}
      {combatant && (
        <LssPauseNotice
          row={combatant}
          onLocal={id =>
            void perform(() => store.changeLssLink(combatant.id, id, "local"))
          }
        />
      )}

      <div className="token-battle-actions">
        {combatant ? (
          <>
            <button
              disabled={busy || combatant.lss?.paused}
              onClick={() => void perform(() => store.roll(combatant.id))}
            >
              ⚄ Бросить инициативу
            </button>
            <button className="quiet" disabled={busy} onClick={() => setRemove(!remove)}>
              Убрать из боя
            </button>
          </>
        ) : (
          <span className="save-note">
            Сохраните карточку или добавьте токен в бой кнопкой ниже.
          </span>
        )}
      </div>
      {remove && combatant && (
        <div className="confirm">
          <span>
            {combatant.lss?.provider === "character-api"
              ? "Убрать только из боя? Токен на карте и лист LSS сохранятся."
              : "Убрать из боя, сохранив карточку?"}
          </span>
          <button
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                await store.dispatch({ kind: "remove", id: combatant.id })
                setRemove(false)
              })
            }
          >
            Убрать
          </button>
          <button onClick={() => setRemove(false)}>Отмена</button>
        </div>
      )}
      <label className="owner-select">
        Владелец токена
        <select
          aria-label="Владелец токена"
          disabled={busy}
          value={profile.assignedOwnerId ?? ""}
          onChange={event => {
            const assignedOwnerId = event.currentTarget.value || null
            void perform(() => store.saveTokenProfile(item.id, { assignedOwnerId }))
          }}
        >
          <option value="">По умолчанию</option>
          {snapshot.party
            .filter(player => player.role === "PLAYER")
            .filter(
              (player, index, list) =>
                list.findIndex(other => other.id === player.id) === index,
            )
            .map(player => (
              <option key={player.id} value={player.id}>
                {player.name}
              </option>
            ))}
          {profile.assignedOwnerId &&
            !snapshot.party.some(player => player.id === profile.assignedOwnerId) && (
              <option value={profile.assignedOwnerId}>Игрок не в сети</option>
            )}
        </select>
      </label>
      <TokenEditor
        key={snapshot.sceneKey + item.id}
        inline
        item={item}
        profile={profile}
        combatant={combatant}
        removed={snapshot.removedTokenIds.includes(item.id)}
        settings={snapshot.settings}
        defaultFaction="npc"
        disabled={busy}
        gm
        onSave={(patch, options) => store.saveTokenProfile(item.id, patch, options)}
        onAdd={initiative => store.addTokens([item], { initiative })}
        onClose={close}
      />
    </div>
  )
}
