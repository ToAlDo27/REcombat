import { useEffect, useState } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { connectLss } from "./lssConnect"
import { LSS_CLIENT_DOMAIN } from "./lssCharacterAuth"
import { LssSessionVault, type LssSession } from "./lssSession"
import { type Snapshot } from "./types"
import { LSS_LOCAL_CONTROL } from "./lssProtocol"
import type { LssPendingCommand } from "./lssPending"
import { listenToLss, useLssRoster } from "./useLssRoster"
import { isLssParticipant, lssTarget, sheetId } from "./lssParticipants"
import { isLssBindingApproved } from "./lssBindings"
import { store } from "./store"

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
  const roster = useLssRoster(!!gmId)
  const [importResult, setImportResult] = useState("")
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    if (!gmId || !roomId) {
      setSession(null)
      return
    }
    const vault = new LssSessionVault(roomId, gmId)
    const read = () => setSession(vault.read())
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

  if (!gmId) return null
  const characters =
    roster.connected && connection.state === "connected" ? roster.characters : null
  const present = new Set(snapshot.combatants.map(sheetId))
  const missing = characters?.filter(entry => !present.has(entry.characterId)).length ?? 0
  const needsApproval = snapshot.combatants.some(
    row =>
      isLssParticipant(row) &&
      lssTarget(row, snapshot.items) === row.id &&
      characters?.some(entry => entry.characterId === sheetId(row)) &&
      !isLssBindingApproved(roomId, gmId, row.id, sheetId(row)!),
  )
  const importAll = async () => {
    if (!characters?.length || importing) return
    setImporting(true)
    setError("")
    setImportResult("")
    try {
      const count = await store.importLssCharacters(characters)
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
    if (busy) return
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
          {connection.message && <p role="status">{connection.message}</p>}
          {session.roomCode && (
            <div className="lss-code">
              <span>Код для игроков</span>
              <strong>{session.roomCode}</strong>
            </div>
          )}
          {!session.roomCode && (
            <p>
              Код комнаты не получен от LSS. Проверьте подключение у разработчиков LSS.
            </p>
          )}
          {session.roomCode && <p>Введите код в меню «Комната» на листе LSS.</p>}
          {connection.state === "connected" && (
            <div className="lss-import">
              <span>
                {!characters
                  ? "Загружаем состав комнаты…"
                  : !characters.length
                    ? "Пока нет подключённых листов."
                    : `В бою ${characters.length - missing} из ${
                        characters.length
                      } персонажей комнаты`}
              </span>
              <button
                type="button"
                className="primary"
                onClick={importAll}
                disabled={
                  !characters?.length || importing || busy || (!missing && !needsApproval)
                }
              >
                {importing
                  ? "Переносим…"
                  : characters?.length && !missing
                    ? needsApproval
                      ? "Подтвердить синхронизацию"
                      : "Все персонажи в REcombat"
                    : "Добавить всех в REcombat"}
              </button>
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
          <p>
            В окне LSS подтвердите доступ для {LSS_CLIENT_DOMAIN}. Здесь появится код, по
            которому игроки подключат свои листы.
          </p>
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
