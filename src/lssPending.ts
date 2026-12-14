import { isSheetCondition, validLevel } from "./lssConditions"
import type { LssConditionId } from "./types"
import type { LssRequestedAction } from "./lssProtocol"
export type LssPendingKind = "health" | "initiative" | "condition"

export type LssPendingCommand = {
  requestId: string
  characterId: string
  tokenId: string
  kind: LssPendingKind
  action: LssRequestedAction["type"]
  condition?: LssConditionId
  amount?: number
  sentAt: number
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">
type Lock = <T>(name: string, operation: () => Promise<T>) => Promise<T>

export const LSS_PENDING_CHANGED = "com.toaldo27.recombat/lss-pending-changed"
const MAX_PENDING = 256
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)

function valid(value: unknown): value is LssPendingCommand {
  return (
    object(value) &&
    typeof value.requestId === "string" &&
    /^[a-z\d_-]{1,128}$/iu.test(value.requestId) &&
    typeof value.characterId === "string" &&
    /^[a-f\d]{24}$/iu.test(value.characterId) &&
    typeof value.tokenId === "string" &&
    value.tokenId.length > 0 &&
    value.tokenId.length <= 200 &&
    (value.kind === "condition"
      ? value.action === "exhaustion.set"
        ? validLevel(value.amount) && value.condition === undefined
        : (value.action === "condition.add" || value.action === "condition.remove") &&
          isSheetCondition(value.condition) &&
          value.amount === undefined
      : value.condition === undefined &&
        (value.action === "initiative.roll"
          ? value.kind === "initiative" && value.amount === undefined
          : value.kind === "health" &&
            ["health.damage", "health.heal", "hp.temp.set"].includes(
              String(value.action),
            ) &&
            typeof value.amount === "number" &&
            Number.isSafeInteger(value.amount) &&
            value.amount >= (value.action === "hp.temp.set" ? 0 : 1) &&
            value.amount <= 1_000_000)) &&
    typeof value.sentAt === "number" &&
    Number.isSafeInteger(value.sentAt) &&
    value.sentAt >= 0
  )
}

const browserLock: Lock = (name, operation) => {
  if (!navigator.locks)
    throw new Error("Браузер не поддерживает безопасное сохранение действий LSS.")
  return navigator.locks.request(name, operation)
}

/** Local recovery details never include access tokens and are not shared in the scene. */
export class LssPendingJournal {
  private readonly key: string

  constructor(
    sessionKey: string,
    roomId: string,
    private readonly storage: Storage = window.localStorage,
    private readonly lock: Lock = browserLock,
  ) {
    if (!sessionKey || !/^[a-f\d]{24}$/iu.test(roomId))
      throw new Error("Не удалось определить комнату LSS для восстановления действий.")
    this.key = `${sessionKey}/pending/${roomId.toLowerCase()}`
  }

  read(): LssPendingCommand[] {
    let raw: string | null
    try {
      raw = this.storage.getItem(this.key)
    } catch {
      throw new Error("Браузер заблокировал восстановление действий LSS.")
    }
    if (!raw) return []
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error("Не удалось прочитать ожидающие действия LSS. Проверьте листы.")
    }
    if (
      !Array.isArray(parsed) ||
      parsed.length > MAX_PENDING ||
      parsed.some(entry => !valid(entry)) ||
      new Set(parsed.map(entry => entry.requestId)).size !== parsed.length
    )
      throw new Error("Не удалось прочитать ожидающие действия LSS. Проверьте листы.")
    return parsed.map(entry => ({ ...entry })) as LssPendingCommand[]
  }

  private write(entries: LssPendingCommand[], errorMessage: string) {
    try {
      this.storage.setItem(this.key, JSON.stringify(entries))
    } catch {
      throw new Error(errorMessage)
    }
    window.dispatchEvent(new Event(LSS_PENDING_CHANGED))
  }

  async add(entry: LssPendingCommand): Promise<void> {
    if (!valid(entry)) throw new Error("Некорректный ID действия LSS.")
    await this.lock(`${this.key}/write`, async () => {
      const entries = this.read()
      if (entries.some(item => item.requestId === entry.requestId))
        throw new Error("Это действие LSS уже отправлено. Проверьте его результат.")
      if (
        entries.some(
          item =>
            item.characterId.toLowerCase() === entry.characterId.toLowerCase() &&
            item.kind === entry.kind,
        )
      )
        throw new Error(
          "Предыдущее действие LSS ещё не подтверждено. Проверьте его в настройках LSS.",
        )
      if (entries.length >= MAX_PENDING)
        throw new Error("Слишком много неподтверждённых действий LSS. Проверьте листы.")
      this.write(
        [...entries, { ...entry }],
        "Не удалось сохранить ID действия LSS. Команда не отправлена.",
      )
    })
  }

  async remove(requestId: string): Promise<void> {
    await this.lock(`${this.key}/write`, async () => {
      const entries = this.read()
      const remaining = entries.filter(entry => entry.requestId !== requestId)
      if (remaining.length !== entries.length)
        this.write(
          remaining,
          "Не удалось обновить журнал действий LSS. Проверьте лист перед повтором.",
        )
    })
  }
}
