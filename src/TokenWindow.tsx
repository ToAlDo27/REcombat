import { useEffect, useState, useSyncExternalStore } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { store } from "./store"
import { canEdit } from "./model"
import TokenEditor from "./TokenEditor"
import { readTokenProfile } from "./tokenData"
import { openSheetWindow, TOKEN_WINDOW_ID } from "./tokenWindowApi"
import { LssSheetWindow } from "./LssSheetWindow"
import { sheetId } from "./lssParticipants"
import { openConditionWindow } from "./conditionWindowApi"
import "./conditions.css"
import { LssBindingWindow } from "./LssBindingWindow"
import { LssPauseNotice } from "./LssPauseNotice"

const query = new URLSearchParams(location.search)
const tokenId = query.get("token") ?? ""
export function TokenWindow() {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [remove, setRemove] = useState(false)
  useEffect(() => store.start(), [])
  const close = () => {
    void OBR.modal.close(TOKEN_WINDOW_ID).catch(() => undefined)
  }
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
  const item = snapshot.items.find(
    item =>
      item.id === tokenId &&
      item.type === "IMAGE" &&
      ["CHARACTER", "MOUNT"].includes(item.layer) &&
      (snapshot.actor?.role === "GM" || item.visible),
  )
  const combatant = snapshot.combatants.find(c => c.tokenId === tokenId)
  const profile =
    combatant ??
    snapshot.tokenProfiles[tokenId] ??
    (item
      ? readTokenProfile(item, snapshot.actor?.role === "GM" ? "npc" : "pc")
      : undefined)
  const editable =
    !!snapshot.actor &&
    !!item &&
    (combatant
      ? canEdit(combatant, snapshot.actor, snapshot.settings)
      : snapshot.actor.role === "GM" ||
        snapshot.settings.playerEdit === "all" ||
        item.createdUserId === snapshot.actor.id)
  const hidden =
    profile?.faction === "npc" &&
    snapshot.actor?.role !== "GM" &&
    snapshot.settings.hideNpcStats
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
  return (
    <main className="token-window">
      <header className="brand">
        <img src="./icon.svg" alt="" />
        <div>
          <strong>REcombat</strong>
          <span>{profile?.name ?? "Данные токена"}</span>
        </div>
        <button className="quiet" aria-label="Закрыть окно токена" onClick={close}>
          ×
        </button>
      </header>
      {(error || snapshot.error) && (
        <p className="error" role="alert">
          {error || snapshot.error}
        </p>
      )}
      {!OBR.isAvailable ? (
        <p>Откройте это окно через меню токена в Owlbear Rodeo.</p>
      ) : !snapshot.ready || snapshot.loading ? (
        <p role="status">Загружаем данные токена…</p>
      ) : !item || !profile ? (
        <p role="alert">Токен удалён или недоступен в текущей сцене.</p>
      ) : (
        <>
          {hidden ? (
            <p>Показатели NPC скрыты ведущим.</p>
          ) : (
            <>
              <nav className="token-tabs" aria-label="Разделы токена">
                <button type="button" aria-pressed="true">
                  Данные
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void perform(async () => {
                      await openConditionWindow({ tokenId })
                      await OBR.modal.close(TOKEN_WINDOW_ID)
                    })
                  }
                >
                  Состояния
                </button>
                {sheetId(profile) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void perform(() => openSheetWindow({ tokenId }))}
                  >
                    Лист LSS ↗
                  </button>
                )}
              </nav>
              <>
                <div className="token-summary" aria-label="Состояние токена">
                  <span>
                    ХП{" "}
                    <b>
                      {profile.lss?.provider === "character-api" &&
                      profile.lss.unavailable?.includes("hp")
                        ? "—/—"
                        : `${profile.hp}/${profile.maxHp}`}
                    </b>
                  </span>
                  <span
                    className={profile.temporaryAc ? "temporary-ac-value" : undefined}
                  >
                    КЗ{" "}
                    <b>
                      {profile.temporaryAc?.value ??
                        (profile.lss?.provider === "character-api" &&
                        profile.lss.unavailable?.includes("ac")
                          ? "—"
                          : profile.ac)}
                    </b>
                    {profile.temporaryAc &&
                      ` (временно, ${profile.temporaryAc.remaining} р.)`}
                  </span>
                  <span>
                    Инициатива <b>{profile.initiative ?? "—"}</b>
                  </span>
                </div>
                {combatant && (
                  <LssPauseNotice
                    row={combatant}
                    onLocal={
                      snapshot.actor?.role === "GM"
                        ? id =>
                            void perform(() =>
                              store.changeLssLink(combatant.id, id, "local"),
                            )
                        : undefined
                    }
                  />
                )}
                <div className="token-battle-actions">
                  {combatant ? (
                    <>
                      <button
                        disabled={!editable || busy || combatant.lss?.paused}
                        onClick={() => void perform(() => store.roll(combatant.id))}
                      >
                        ⚄ Бросить инициативу
                      </button>
                      <button
                        className="quiet"
                        disabled={!editable || busy}
                        onClick={() => setRemove(!remove)}
                      >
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
                <TokenEditor
                  key={snapshot.sceneKey + item.id}
                  inline
                  item={item}
                  profile={profile}
                  combatant={combatant}
                  removed={snapshot.removedTokenIds.includes(item.id)}
                  settings={snapshot.settings}
                  defaultFaction={snapshot.actor?.role === "GM" ? "npc" : "pc"}
                  disabled={!editable || busy}
                  canLinkLss={snapshot.actor?.role === "GM"}
                  onSave={(patch, options) =>
                    store.saveTokenProfile(item.id, patch, options)
                  }
                  onAdd={initiative => store.addTokens([item], { initiative })}
                  onClose={close}
                />
              </>
            </>
          )}
        </>
      )}
    </main>
  )
}
