import { useEffect, useState } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { connectLss } from "./lssConnect"
import { LSS_CLIENT_DOMAIN, lssRoomName } from "./lssCharacterAuth"
import { LSS_ORIGIN } from "./lss"
import { LssSessionVault, lssSessionKey, type LssSession } from "./lssSession"
import { readAutomation, saveAutomation, type LssAutomation } from "./lssAutomation"
import { LssCode, LssPlayerInvite } from "./LssInvite"
import { type Snapshot } from "./types"
import { LSS_LOCAL_CONTROL } from "./lssProtocol"
import type { LssPendingCommand } from "./lssPending"
import { listenToLss, useLssRoster } from "./useLssRoster"
import { isLssParticipant, lssTarget, sheetId } from "./lssParticipants"
import { isLssBindingApproved } from "./lssBindings"
import { store } from "./store"
import { conditionDefinition } from "./conditions"

export function LssConnectionPanel({ snapshot }: { snapshot: Snapshot }) {
  const [session, setSession] = useState<LssSession | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [connection, setConnection] = useState<{
    state: string
    message: string
    pending: LssPendingCommand[]
    pendingError: string
    rollGap: boolean
  }>({
    state: "offline",
    message: "",
    pending: [],
    pendingError: "",
    rollGap: false,
  })
  const gmId = snapshot.actor?.role === "GM" ? snapshot.actor.id : ""
  const roomId = OBR.room.id
  const vaultKey = lssSessionKey(roomId, gmId)
  const [options, setOptions] = useState<LssAutomation>(() =>
    readAutomation(vaultKey, true),
  )
  const roster = useLssRoster(!!gmId)
  const [importResult, setImportResult] = useState("")
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    if (!gmId || !roomId) {
      setSession(null)
      return
    }
    const vault = new LssSessionVault(roomId, gmId)
    const read = () => {
      const current = vault.read()
      setSession(current)
      setOptions(readAutomation(vault.key, !current))
    }
    read()
    window.addEventListener("storage", read)
    return () => window.removeEventListener("storage", read)
  }, [gmId, roomId])
  useEffect(() => {
    if (!gmId || !snapshot.actor) return
    const connectionId = snapshot.actor.connectionId
    const stop = listenToLss(event => {
      const data = event.data as {
        type?: string
        state?: string
        message?: string
        pending?: LssPendingCommand[]
        pendingError?: string
        rollGap?: boolean
      } | null
      if (event.connectionId !== connectionId || data?.type !== "status") return
      setConnection({
        state: data.state ?? "offline",
        message: data.message ?? "",
        pending: Array.isArray(data.pending) ? data.pending : [],
        pendingError: data.pendingError ?? "",
        rollGap: data.rollGap === true,
      })
    })
    void OBR.broadcast.sendMessage(
      LSS_LOCAL_CONTROL,
      { type: "query" },
      { destination: "LOCAL" },
    )
    return stop
  }, [gmId, snapshot.actor])

  if (!gmId)
    return snapshot.actor?.role === "PLAYER" ? (
      <LssPlayerInvite key={snapshot.actor.connectionId} snapshot={snapshot} />
    ) : null
  const persist = (next: LssAutomation) => {
    try {
      saveAutomation(vaultKey, next)
      setOptions(next)
      setError("")
      return true
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Не удалось сохранить настройки.",
      )
      return false
    }
  }
  const roomLabel = roomId && (
    <div className="lss-room-label">
      <span>Имя для LSS</span>
      <strong>{lssRoomName(roomId)}</strong>
      {session?.roomCode && /^[a-zA-Z0-9]{6}$/u.test(session.roomCode) && (
        <a
          href={`${LSS_ORIGIN}/iframe/room/?code=${encodeURIComponent(session.roomCode)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Настройки комнаты ↗
        </a>
      )}
    </div>
  )
  const preferences = (
    <fieldset className="lss-automation" disabled={busy || importing}>
      <legend className="visually-hidden">Автоматизация LSS</legend>
      <label>
        <input
          type="checkbox"
          checked={options.importNew}
          onChange={event =>
            persist({ ...options, importNew: event.currentTarget.checked })
          }
        />
        Автоматически добавлять новых персонажей
      </label>
      <label>
        <input
          type="checkbox"
          checked={options.showCode}
          onChange={event =>
            persist({ ...options, showCode: event.currentTarget.checked })
          }
        />
        Показывать код игрокам в этой комнате Owlbear
      </label>
    </fieldset>
  )
  const characters =
    roster.connected && connection.state === "connected" ? roster.characters : null
  const present = new Set(snapshot.combatants.map(sheetId))
  const excluded = new Set(snapshot.removedLssIds)
  const available = characters?.filter(entry => !excluded.has(entry.characterId)) ?? []
  const missing = available.filter(entry => !present.has(entry.characterId)).length
  const returning =
    characters?.filter(
      entry => excluded.has(entry.characterId) && !present.has(entry.characterId),
    ) ?? []
  const local = new Map(
    snapshot.combatants.filter(row => row.localLssId).map(row => [row.localLssId, row]),
  )
  const needsApproval = snapshot.combatants.some(
    row =>
      isLssParticipant(row) &&
      lssTarget(row, snapshot.items) === row.id &&
      characters?.some(entry => entry.characterId === sheetId(row)) &&
      !isLssBindingApproved(roomId, gmId, row.id, sheetId(row)!),
  )
  const importCharacters = async (restoreId?: string) => {
    if (!characters?.length || importing) return
    setImporting(true)
    setError("")
    setImportResult("")
    try {
      const copy = restoreId && local.get(restoreId)
      if (restoreId && copy) {
        await store.changeLssLink(copy.id, restoreId, "relink")
        setImportResult("Связь восстановлена. Показатели обновятся из листа.")
        return
      }
      const count = await store.importLssCharacters(
        restoreId
          ? returning.filter(entry => entry.characterId === restoreId)
          : available,
      )
      setImportResult(
        count ? `Добавлено в REcombat: ${count}.` : "Синхронизация подтверждена.",
      )
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось перенести персонажей.",
      )
    } finally {
      setImporting(false)
    }
  }
  const sendControl = (type: string, requestId?: string) => {
    void OBR.broadcast
      .sendMessage(
        LSS_LOCAL_CONTROL,
        { type, ...(requestId ? { requestId } : {}) },
        { destination: "LOCAL" },
      )
      .catch(() => setError("Не удалось связаться с подключением LSS."))
  }
  const connect = () => {
    if (busy || !persist(options)) return
    setError("")
    setBusy(true)
    void connectLss({
      externalRoomId: roomId,
      gmId,
      ...(session ? { roomId: session.roomId } : {}),
    })
      .then(async next => {
        setSession(next)
        await OBR.broadcast.sendMessage(
          LSS_LOCAL_CONTROL,
          { type: "changed" },
          { destination: "LOCAL" },
        )
      })
      .catch(cause =>
        setError(cause instanceof Error ? cause.message : "Не удалось подключить LSS."),
      )
      .finally(() => setBusy(false))
  }
  const disconnect = () => {
    setError("")
    setImportResult("")
    new LssSessionVault(roomId, gmId).clear()
    setSession(null)
    void OBR.broadcast.sendMessage(
      LSS_LOCAL_CONTROL,
      { type: "changed" },
      { destination: "LOCAL" },
    )
  }
  return (
    <details className="settings lss-connection">
      <summary>
        Long Story Short{" "}
        <span>
          {session
            ? connection.state === "connected"
              ? "Связь активна"
              : connection.state === "connecting"
                ? "Подключение…"
                : "Нет связи"
            : "Подключить комнату"}
        </span>
      </summary>
      {session ? (
        <div>
          {roomLabel}
          {connection.message && <p role="status">{connection.message}</p>}
          {session.roomCode && (
            <LssCode
              key={session.roomCode}
              label="Код для игроков"
              code={session.roomCode}
            />
          )}
          {!session.roomCode && (
            <p>
              Код комнаты не получен от LSS. Проверьте подключение у разработчиков LSS.
            </p>
          )}
          {session.roomCode && <p>Игрок вводит код в меню «Комната» своего листа LSS.</p>}
          {preferences}
          {connection.state === "connected" && (
            <div className="lss-import">
              <span>
                {!characters
                  ? "Загружаем состав комнаты…"
                  : !characters.length
                    ? "Пока нет подключённых листов."
                    : `Связано с REcombat · ${
                        characters.filter(entry => present.has(entry.characterId)).length
                      } из ${characters.length}`}
              </span>
              {((!options.importNew && !returning.length) ||
                !!missing ||
                needsApproval) && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => void importCharacters()}
                  disabled={
                    !characters?.length ||
                    importing ||
                    busy ||
                    (!missing && !needsApproval)
                  }
                >
                  {importing
                    ? "Переносим…"
                    : characters?.length && !missing
                      ? needsApproval
                        ? "Подтвердить синхронизацию"
                        : "Все персонажи в REcombat"
                      : returning.length
                        ? "Добавить новых в REcombat"
                        : "Добавить всех в REcombat"}
                </button>
              )}
              {returning.length > 0 && (
                <div className="lss-return">
                  <strong>Только вручную</strong>
                  {returning.map(({ characterId, name }) => {
                    const copy = local.get(characterId)
                    const label = (copy?.name ?? name) + " · " + characterId.slice(-6)
                    const action = copy ? "Снова связать" : "Вернуть в бой"
                    return (
                      <div key={characterId}>
                        <span>
                          {label}
                          {copy && " · Локальный"}
                        </span>
                        <button
                          type="button"
                          disabled={busy || importing}
                          aria-label={action + " · " + label}
                          onClick={() => void importCharacters(characterId)}
                        >
                          {action}
                        </button>
                      </div>
                    )
                  })}
                  {returning.some(entry => local.has(entry.characterId)) && (
                    <span>
                      При повторной привязке ХП и КЗ обновятся из листа. Локальные правки
                      в LSS не отправятся.
                    </span>
                  )}
                </div>
              )}
              {importResult && <span role="status">{importResult}</span>}
            </div>
          )}
          <p>
            Для команд оставьте лист открытым. Для передачи бросков включите отправку
            сообщений.
          </p>
          {connection.rollGap && (
            <div className="lss-notice" role="status">
              <p>
                Во время разрыва связи броски могли не попасть в REcombat. Проверьте
                инициативу в листах и при необходимости внесите её вручную.
              </p>
              <button type="button" onClick={() => sendControl("ack-roll-gap")}>
                Инициативу проверил
              </button>
            </div>
          )}
          {connection.pendingError && (
            <p className="error" role="alert">
              {connection.pendingError}
            </p>
          )}
          {connection.pending.length > 0 && (
            <div className="lss-notice">
              <p>Действия LSS на проверке: {connection.pending.length}</p>
              <ul>
                {connection.pending.map(entry => {
                  const name =
                    snapshot.combatants.find(row => sheetId(row) === entry.characterId)
                      ?.name ||
                    snapshot.items.find(item => item.id === entry.tokenId)?.name ||
                    "Персонаж"
                  const action = {
                    "health.damage": "урон",
                    "health.heal": "лечение",
                    "hp.temp.set": "временные ХП",
                    "initiative.roll": "инициатива",
                    "condition.add":
                      "наложить " +
                      (entry.condition
                        ? conditionDefinition(entry.condition).name
                        : "состояние"),
                    "condition.remove":
                      "снять " +
                      (entry.condition
                        ? conditionDefinition(entry.condition).name
                        : "состояние"),
                    "exhaustion.set": "истощение",
                  }[entry.action]
                  return (
                    <li key={entry.requestId}>
                      <span>
                        {name}: {action}
                        {entry.amount === undefined ? "" : ` ${entry.amount}`}
                      </span>{" "}
                      <button
                        type="button"
                        aria-label={`Я проверил лист ${name}: ${action}${
                          entry.amount === undefined ? "" : ` ${entry.amount}`
                        }`}
                        onClick={() => sendControl("ack-pending", entry.requestId)}
                      >
                        Я проверил лист
                      </button>
                    </li>
                  )
                })}
              </ul>
              <p>Если результат неизвестен, проверьте лист перед повторным действием.</p>
              <button type="button" onClick={() => sendControl("reconcile")}>
                Проверить результаты ещё раз
              </button>
            </div>
          )}
          {connection.state === "offline" && (
            <button type="button" onClick={connect} disabled={busy}>
              {busy ? "Подключаем…" : "Подключить заново"}
            </button>
          )}
          <button
            type="button"
            className="quiet"
            onClick={disconnect}
            disabled={busy || importing}
          >
            Отключить LSS
          </button>
        </div>
      ) : (
        <div>
          {roomLabel}
          <p>
            В окне LSS подтвердите доступ для {LSS_CLIENT_DOMAIN}. Здесь появится код, по
            которому игроки подключат свои листы.
          </p>
          {preferences}
          {busy && (
            <p role="status">Оставьте панель открытой до завершения подключения.</p>
          )}
          <button type="button" onClick={connect} disabled={busy}>
            {busy ? "Подключаем…" : "Подключить LSS"}
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </details>
  )
}
