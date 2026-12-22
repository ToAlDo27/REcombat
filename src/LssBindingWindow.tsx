import { useEffect, useState } from "react"
import OBR, { isImage } from "@owlbear-rodeo/sdk"
import { store } from "./store"
import { readTokenProfile } from "./tokenData"
import { useLssRoster } from "./useLssRoster"
import { isLssParticipant, sheetId } from "./lssParticipants"
import { approvedMapLinks, isLssBindingApproved } from "./lssBindings"
import type { Snapshot } from "./types"
import { ownBindingTarget, requestOwnBinding } from "./lssOwnBinding"
import { isOwnCharacter } from "./visibility"
import "./lss-binding.css"

export function LssBindingWindow({
  snapshot,
  tokenId,
  close,
}: {
  snapshot: Snapshot
  tokenId: string
  close: () => void
}) {
  const gm = snapshot.actor?.role === "GM" ? snapshot.actor : null
  const roster = useLssRoster(!!gm)
  const [query, setQuery] = useState("")
  const [choice, setChoice] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [scene, setScene] = useState("")
  useEffect(() => {
    document.title = "Привязка персонажа LSS · REcombat"
    if (snapshot.ready && !scene) setScene(snapshot.sceneKey)
  }, [scene, snapshot.ready, snapshot.sceneKey])
  const item = snapshot.items.find(row => row.id === tokenId)
  const valid = item && isImage(item) && ["CHARACTER", "MOUNT"].includes(item.layer)
  const profile = valid
    ? snapshot.tokenProfiles[tokenId] ?? readTokenProfile(item)
    : undefined
  const currentId = profile?.lss?.characterId.toLowerCase()
  const byCharacter = new Map(snapshot.combatants.map(row => [sheetId(row), row]))
  const local = new Set(snapshot.combatants.map(row => row.localLssId))
  const configured = gm && approvedMapLinks(snapshot, OBR.room.id, gm.id)
  const saved = snapshot.combatants
    .filter(
      row =>
        gm &&
        isLssParticipant(row) &&
        isLssBindingApproved(OBR.room.id, gm.id, row.id, sheetId(row)!),
    )
    .map(row => ({ characterId: sheetId(row)!, name: row.name }))
  const playerSheets = snapshot.combatants
    .filter(
      row =>
        !!snapshot.actor &&
        ownBindingTarget(snapshot, snapshot.actor.id, row.id, tokenId),
    )
    .map(row => ({ characterId: sheetId(row)!, name: row.name }))
  const characters = gm
    ? roster.connected && roster.characters
      ? roster.characters
      : saved
    : playerSheets
  const filter = query.trim().toLocaleLowerCase()
  const matches = characters.filter(
    row =>
      row.name.toLocaleLowerCase().includes(filter) || row.characterId.includes(filter),
  )
  const attached = (id: string) => {
    if (local.has(id)) return true
    if (configured?.get(id)?.some(other => other !== tokenId)) return true
    const row = byCharacter.get(id)
    return (
      row?.tokenId &&
      row.tokenId !== tokenId &&
      snapshot.items.some(other => other.id === row.tokenId)
    )
  }
  const selected = matches.find(
    row => row.characterId === choice && !attached(row.characterId),
  )
  const current =
    currentId &&
    (characters.find(row => row.characterId === currentId)?.name ??
      byCharacter.get(currentId)?.name ??
      profile?.name)
  const problem =
    !snapshot.ready || snapshot.loading || !snapshot.actor
      ? "Загружаем данные токена…"
      : !valid || (scene && snapshot.sceneKey !== scene)
        ? "Токен недоступен. Выберите его в текущей сцене."
        : !gm && (!item?.visible || !profile || !isOwnCharacter(snapshot, profile, item))
          ? "Для привязки выберите свой токен. Мастер может назначить вам владельца."
          : ""
  const save = async () => {
    if (problem || saving || (!currentId && !selected)) return
    setSaving(true)
    setError("")
    try {
      if (gm && currentId) await store.unbindLssToken(tokenId)
      else if (gm && selected) await store.bindLssToken(tokenId, selected)
      else if (!gm && selected) {
        const row = byCharacter.get(selected.characterId)
        if (!row) throw new Error("Лист не найден.")
        await requestOwnBinding(snapshot, row.id, tokenId)
      } else return
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось изменить привязку.")
      setSaving(false)
    }
  }
  return (
    <main className="lss-bind" aria-labelledby="bind-title">
      <header>
        <div>
          <p className="eyebrow">REcombat · Long Story Short</p>
          <h1 id="bind-title">Привязка персонажа</h1>
        </div>
        <button
          type="button"
          className="quiet"
          aria-label="Закрыть"
          onClick={close}
          disabled={saving}
        >
          ×
        </button>
      </header>
      {problem ? (
        <p role="status">{problem}</p>
      ) : (
        <>
          <div className="bind-token">
            <img src="./lss-link.svg" alt="" />
            <div>
              <small>Токен на карте</small>
              <strong>{item?.name || "Без имени"}</strong>
            </div>
          </div>
          {currentId ? (
            <section className="bind-current">
              <h2>Привязан к персонажу</h2>
              <strong>
                {current} · {currentId.slice(-6)}
              </strong>
              <p>Если отвязать токен, лист в LSS сохранится.</p>
            </section>
          ) : !characters.length ? (
            <p className="bind-empty" role="status">
              {!gm
                ? "Сначала мастер должен назначить вам импортированный лист LSS. Затем выберите свободный принадлежащий вам токен."
                : !roster.connected
                  ? "Подключите комнату LSS в REcombat или импортируйте персонажей."
                  : roster.characters
                    ? "В комнате пока нет персонажей. Подключите лист по коду комнаты."
                    : "Загружаем персонажей…"}
            </p>
          ) : (
            <>
              <label htmlFor="sheet-search">Кому принадлежит токен?</label>
              <input
                id="sheet-search"
                type="search"
                autoFocus
                autoComplete="off"
                placeholder="Поиск по имени или ID"
                value={query}
                onChange={event => setQuery(event.target.value)}
              />
              <fieldset className="bind-list" disabled={saving}>
                <legend className="visually-hidden">Персонажи LSS</legend>
                {!matches.length && (
                  <p role="status">Никого не нашли. Измените запрос.</p>
                )}
                {matches.map(({ characterId, name }) => {
                  const busy = !!attached(characterId)
                  const row = byCharacter.get(characterId)
                  return (
                    <label className="bind-option" key={characterId}>
                      <input
                        type="radio"
                        name="character"
                        value={characterId}
                        disabled={busy}
                        checked={choice === characterId}
                        onChange={() => setChoice(characterId)}
                      />
                      <span>
                        <strong>{name}</strong>
                        <small>ID · {characterId.slice(-6)}</small>
                      </span>
                      <small>
                        {local.has(characterId)
                          ? "Локальный"
                          : busy
                            ? "Уже привязан"
                            : row
                              ? "В REcombat"
                              : "В комнате"}
                      </small>
                    </label>
                  )
                })}
              </fieldset>
              {matches.some(row => local.has(row.characterId)) && (
                <p>
                  Для локальной карточки выберите «Снова связать» в разделе Long Story
                  Short.
                </p>
              )}
            </>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="bind-actions">
            <button type="button" className="quiet" onClick={close} disabled={saving}>
              Отмена
            </button>
            <button
              type="button"
              className="primary"
              onClick={save}
              disabled={saving || (!gm && !!currentId) || (!currentId && !selected)}
            >
              {saving
                ? "Сохраняем…"
                : currentId
                  ? gm
                    ? "Отвязать токен"
                    : "Уже привязан"
                  : "Привязать токен"}
            </button>
          </div>
        </>
      )}
    </main>
  )
}
