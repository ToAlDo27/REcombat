import OBR from "@owlbear-rodeo/sdk"
import { LSS_COMMAND_CHANNEL, type LssRequestedAction } from "./lssProtocol"
import type { CombatStore } from "./store"

// Owlbear unsubscribes the entire frame from a channel. Keep the shared
// subscription until every concurrent command has finished.
type CommandListener = (event: { connectionId: string; data: unknown }) => void
const listeners = new Set<CommandListener>()
let unsubscribe: (() => void) | undefined
export function listenForLssCommands(callback: CommandListener) {
  listeners.add(callback)
  unsubscribe ??= OBR.broadcast.onMessage(LSS_COMMAND_CHANNEL, event => {
    for (const listener of listeners) listener(event)
  })
  return () => {
    listeners.delete(callback)
    if (!listeners.size) {
      unsubscribe?.()
      unsubscribe = undefined
    }
  }
}

/** Ask the GM's background frame to act; credentials never pass through Owlbear. */
export function requestLssAction(
  store: CombatStore,
  tokenId: string,
  action: LssRequestedAction,
  expectedCharacterId?: string,
): Promise<void> {
  const actor = store.getSnapshot().actor
  if (!actor) return Promise.reject(new Error("Не удалось определить участника комнаты."))
  const requestId = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    let finished = false
    let target = ""
    const candidates = new Set<string>()
    const finish = (error?: string) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      stop()
      if (error) reject(new Error(error))
      else resolve()
    }
    const stop = listenForLssCommands(event => {
      const state = store.getSnapshot()
      const sender = [state.actor, ...state.party].find(
        candidate =>
          candidate?.connectionId === event.connectionId && candidate.role === "GM",
      )
      const value = event.data as Record<string, unknown> | null
      if (
        !sender ||
        !value ||
        value.requestId !== requestId ||
        value.requester !== actor.connectionId
      )
        return
      if (value.type === "available" && !target) {
        candidates.add(sender.connectionId)
        return
      }
      if (
        value.type !== "result" ||
        event.connectionId !== target ||
        !["ok", "error", "accepted"].includes(String(value.status))
      )
        return
      if (value.status === "accepted") {
        clearTimeout(timer)
        const delay =
          typeof value.retryAfterMs === "number" &&
          Number.isSafeInteger(value.retryAfterMs)
            ? Math.max(0, Math.min(value.retryAfterMs, 23 * 60 * 60_000))
            : 0
        timer = window.setTimeout(
          () =>
            finish(
              "LSS не подтвердил действие. Проверьте лист перед повторной отправкой.",
            ),
          100_000 + delay,
        )
        return
      }
      finish(
        value.status === "error"
          ? String(value.message || "Не удалось выполнить действие LSS.")
          : undefined,
      )
    })
    let timer = window.setTimeout(() => {
      target = [...candidates].sort()[0] ?? ""
      if (!target) return finish("Нет соединения с LSS или доступа к этому токену.")
      timer = window.setTimeout(
        () => finish("Ведущий LSS не ответил. Проверьте лист перед повторной отправкой."),
        10_000,
      )
      void OBR.broadcast
        .sendMessage(
          LSS_COMMAND_CHANNEL,
          {
            type: "request",
            requestId,
            tokenId,
            target,
            action,
            ...(expectedCharacterId ? { expectedCharacterId } : {}),
          },
          { destination: "ALL" },
        )
        .catch(() => finish("Не удалось отправить запрос ведущему."))
    }, 1000)
    void OBR.broadcast
      .sendMessage(
        LSS_COMMAND_CHANNEL,
        { type: "discover", requestId, tokenId, action },
        { destination: "ALL" },
      )
      .catch(() => finish("Не удалось отправить запрос ведущему."))
  })
}
