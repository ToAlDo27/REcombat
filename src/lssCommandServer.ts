import OBR from "@owlbear-rodeo/sdk"
import { canEdit } from "./model"
import { canChangeHealth, canRollInitiative, statsHidden } from "./visibility"
import { isLssParticipant, lssTarget, sheetId } from "./lssParticipants"
import { parseCharacterSnapshot, initiativeFromCharacterReceipt } from "./lssCharacterApi"
import {
  LssApiError,
  type LssCharacterClient,
  type LssCommand,
} from "./lssCharacterClient"
import { applyLinkedInitiative } from "./lssIntegration"
import { LSS_COMMAND_CHANNEL, type LssRequestedAction } from "./lssProtocol"
import { listenForLssCommands } from "./lssCommandGateway"
import {
  conditionConfirmed,
  lockedCondition,
  publishesCondition,
  validConditionAction,
} from "./lssConditions"
import { readTokenProfile } from "./tokenData"
import type { CombatStore } from "./store"
import type { LssPendingJournal, LssPendingCommand } from "./lssPending"

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms))
const validAction = (value: unknown): value is LssRequestedAction => {
  if (!object(value)) return false
  if (validConditionAction(value)) return true
  if (value.type === "initiative.roll")
    return (
      value.intent === undefined ||
      ["normal", "advantage", "disadvantage"].includes(String(value.intent))
    )
  return (
    ["health.damage", "health.heal", "hp.temp.set"].includes(String(value.type)) &&
    typeof value.amount === "number" &&
    Number.isSafeInteger(value.amount) &&
    value.amount >=
      (value.type === "health.damage" || value.type === "health.heal" ? 1 : 0) &&
    value.amount <= 1_000_000
  )
}

/** Only the authenticated GM may execute commands, after checking the sender's room permissions. */
export function startLssCommandServer(options: {
  store: CombatStore
  client: () => LssCharacterClient | null
  known: (characterId: string) => boolean
  supports?: (
    characterId: string,
    action: LssRequestedAction["type"],
  ) => boolean | undefined
  approved: (tokenId: string, characterId: string) => boolean
  applySnapshot: (value: unknown) => Promise<number>
  journal: () => LssPendingJournal | null
  report: (message: string) => void
}) {
  const { store } = options
  const pending = new Map<string, { fingerprint: string; task: Promise<void> }>()
  const queues = new Map<string, Promise<void>>()
  const completed = new Map<string, { fingerprint: string; message?: string }>()
  let stopped = false
  let reconciling: Promise<void> | undefined
  const reply = (requestId: string, requester: string, message?: string) =>
    OBR.broadcast.sendMessage(
      LSS_COMMAND_CHANNEL,
      {
        type: "result",
        requestId,
        requester,
        status: message ? "error" : "ok",
        ...(message ? { message } : {}),
      },
      { destination: "ALL" },
    )

  const execute = async (
    client: LssCharacterClient,
    characterId: string,
    requestId: string,
    action: LssRequestedAction,
    sceneKey: string,
    tokenId: string,
    requester: string,
  ) => {
    const ensureScene = () => {
      const current = store.getSnapshot()
      if (stopped || !current.ready || current.loading || current.sceneKey !== sceneKey)
        throw new Error("Сцена изменилась. Проверьте лист перед повторным действием.")
    }
    ensureScene()
    const actual: LssCommand = action
    const journal = options.journal()
    if (!journal)
      throw new Error("Не удалось сохранить ID действия LSS. Команда не отправлена.")
    const entry: LssPendingCommand = {
      requestId,
      characterId,
      tokenId,
      kind:
        action.type === "initiative.roll"
          ? "initiative"
          : "amount" in action
            ? "health"
            : "condition",
      action: action.type,
      ...("amount" in action
        ? { amount: action.amount }
        : "condition" in action
          ? { condition: action.condition }
          : action.type === "exhaustion.set"
            ? { amount: action.value }
            : {}),
      sentAt: Date.now(),
    }
    await journal.add(entry)
    const rateWait = async (error: LssApiError) => {
      const delay = Math.max(100, error.retryAfterMs ?? 15_000)
      if (
        !Number.isSafeInteger(delay) ||
        delay > 23 * 60 * 60_000 ||
        Date.now() + delay >= entry.sentAt + 24 * 60 * 60_000
      )
        throw new Error(
          "LSS просит повторить действие позже. Проверьте лист перед повтором.",
        )
      void OBR.broadcast
        .sendMessage(
          LSS_COMMAND_CHANNEL,
          {
            type: "result",
            requestId,
            requester,
            status: "accepted",
            retryAfterMs: delay,
          },
          { destination: "ALL" },
        )
        .catch(() => undefined)
      await wait(delay)
      ensureScene()
    }
    const getReceipt = async (): Promise<unknown> => {
      for (;;) {
        try {
          return await client.commandReceipt(characterId, requestId)
        } catch (error) {
          if (!(error instanceof LssApiError) || error.status !== 429) throw error
          await rateWait(error)
        }
      }
    }
    let receipt: unknown
    for (;;) {
      // Recheck the live target after waiting in a queue or backing off on 429.
      // A detached or paused sheet must never receive a delayed write.
      try {
        ensureScene()
        const current = store.getSnapshot()
        const item = current.items.find(row => row.id === tokenId)
        const profile =
          current.combatants.find(row => lssTarget(row, current.items) === tokenId) ??
          (item && (current.tokenProfiles[tokenId] ?? readTokenProfile(item)))
        if (
          sheetId(profile) !== characterId ||
          profile?.lss?.paused ||
          current.removedTokenIds?.includes(tokenId) ||
          !options.known(characterId) ||
          !options.approved(tokenId, characterId)
        )
          throw new Error("Связь с листом изменилась. Команда не отправлена.")
        if (validConditionAction(action)) {
          const id = action.type === "exhaustion.set" ? "exhaustion" : action.condition
          if (options.supports?.(characterId, action.type) === false)
            throw new Error("Это действие сейчас недоступно в листе LSS.")
          if (!publishesCondition(profile?.lss, id))
            throw new Error("Лист не передал данные этого состояния.")
          if (lockedCondition(profile?.lss, id))
            throw new Error(
              "Состояние зависит от другого состояния в LSS. Сначала снимите причину.",
            )
        }
      } catch (reason) {
        await journal.remove(requestId)
        throw reason
      }
      try {
        receipt = await client.command(characterId, requestId, actual)
        break
      } catch (error) {
        if (error instanceof LssApiError && error.status === 429) {
          try {
            await rateWait(error)
          } catch (cause) {
            // A 429 confirms the POST was not accepted; no uncertain write remains.
            await journal.remove(requestId)
            throw cause
          }
          continue
        }
        if (
          error instanceof LssApiError &&
          [400, 401, 403, 404, 409].includes(error.status)
        ) {
          await journal.remove(requestId)
          throw new Error(
            `LSS отклонил действие (HTTP ${error.status}). Проверьте подключение и лист.`,
          )
        }
        try {
          receipt = await getReceipt()
          break
        } catch {
          throw new Error(
            "Результат действия не подтверждён. Проверьте лист перед повтором.",
          )
        }
      }
    }
    const deadline = Date.now() + 95_000
    while (
      object(receipt) &&
      ["queued", "claimed"].includes(String(receipt.phase)) &&
      Date.now() < deadline &&
      !stopped
    ) {
      await wait(1000)
      ensureScene()
      receipt = await getReceipt()
    }
    if (
      !object(receipt) ||
      receipt.requestId !== requestId ||
      typeof receipt.characterId !== "string" ||
      receipt.characterId.toLowerCase() !== characterId
    )
      throw new Error("LSS не подтвердил результат. Проверьте лист перед повтором.")
    if (receipt.phase === "rejected") {
      await journal.remove(requestId)
      if (receipt.code === "revision_conflict")
        throw new Error(
          "Лист LSS изменился во время действия. Проверьте данные и повторите.",
        )
      if (receipt.code === "unavailable")
        throw new Error(
          "Действие недоступно. Проверьте, открыт ли лист LSS и есть ли право его менять.",
        )
      throw new Error("LSS отклонил действие. Проверьте настройки и состояние листа.")
    }
    if (
      receipt.phase === "unknown" ||
      receipt.phase === "queued" ||
      receipt.phase === "claimed"
    )
      throw new Error("Результат не подтверждён. Проверьте лист перед повтором.")
    ensureScene()
    if (action.type === "initiative.roll") {
      const total = initiativeFromCharacterReceipt(receipt, { characterId, requestId })
      if (total === null) throw new Error("LSS не вернул результат инициативы.")
      const id =
        typeof receipt.rollId === "string" && /^[a-z\d_-]{1,128}$/iu.test(receipt.rollId)
          ? receipt.rollId
          : requestId
      await applyLinkedInitiative(
        store,
        characterId,
        total,
        `lss-api-roll:${id}`,
        false,
        "character-api",
        options.approved,
      )
    } else if (receipt.phase === "saved" || receipt.phase === "unchanged") {
      const expectedVersion =
        typeof receipt.serverVersion === "string"
          ? Date.parse(receipt.serverVersion)
          : NaN
      let updated = false
      for (let attempt = 0; attempt < 8; attempt++) {
        ensureScene()
        const snapshot = await client.character(characterId)
        const parsed = parseCharacterSnapshot(snapshot)
        if (
          parsed.status === "current" &&
          parsed.characterId === characterId &&
          (!Number.isFinite(expectedVersion) || parsed.version >= expectedVersion)
        ) {
          await options.applySnapshot(snapshot)
          if (validConditionAction(action) && !conditionConfirmed(parsed, action)) {
            await journal.remove(requestId)
            throw new Error(
              action.type === "condition.remove" &&
              lockedCondition(parsed, action.condition)
                ? "Состояние удерживается другим состоянием в LSS. Сначала снимите причину."
                : "Состояние в листе отличается от запрошенного. Проверьте LSS.",
            )
          }
          updated = true
          break
        }
        await wait(500)
      }
      if (!updated)
        throw new Error("Действие выполнено, но данные LSS ещё не обновились.")
    } else throw new Error("LSS не подтвердил действие. Проверьте лист.")
    await journal.remove(requestId)
  }

  /** After a reload, query old IDs only. Never resend an uncertain action. */
  const reconcile = (): Promise<void> => {
    if (reconciling) return reconciling
    const client = options.client()
    const journal = options.journal()
    if (!client || !journal || stopped) return Promise.resolve()
    const task = (async () => {
      for (const entry of journal.read()) {
        if (stopped || pending.has(entry.requestId)) continue
        try {
          const receipt = await client.commandReceipt(entry.characterId, entry.requestId)
          if (
            !object(receipt) ||
            receipt.requestId !== entry.requestId ||
            typeof receipt.characterId !== "string" ||
            receipt.characterId.toLowerCase() !== entry.characterId.toLowerCase()
          )
            continue
          if (receipt.phase === "rejected") {
            await journal.remove(entry.requestId)
            options.report(
              "LSS отклонил ранее отправленное действие. Проверьте лист персонажа.",
            )
          } else if (entry.kind === "initiative" && receipt.phase === "rolled") {
            const total = initiativeFromCharacterReceipt(receipt, entry)
            if (total === null) continue
            const id =
              typeof receipt.rollId === "string" &&
              /^[a-z\d_-]{1,128}$/iu.test(receipt.rollId)
                ? receipt.rollId
                : entry.requestId
            const applied = await applyLinkedInitiative(
              store,
              entry.characterId,
              total,
              `lss-api-roll:${id}`,
              false,
              "character-api",
              options.approved,
            )
            if (applied > 0) await journal.remove(entry.requestId)
          } else if (
            (entry.kind === "health" || entry.kind === "condition") &&
            ["saved", "unchanged"].includes(String(receipt.phase))
          ) {
            const snapshot = await client.character(entry.characterId)
            const parsed = parseCharacterSnapshot(snapshot)
            const version =
              typeof receipt.serverVersion === "string"
                ? Date.parse(receipt.serverVersion)
                : NaN
            if (
              parsed.status !== "current" ||
              parsed.characterId !== entry.characterId.toLowerCase() ||
              (Number.isFinite(version) && parsed.version < version)
            )
              continue
            await options.applySnapshot(snapshot)
            await journal.remove(entry.requestId)
          }
        } catch {
          // A missing receipt, blocked network or 429 never proves the action failed.
        }
      }
    })()
    reconciling = task.finally(() => {
      reconciling = undefined
    })
    return reconciling
  }

  const receive = (event: { connectionId: string; data: unknown }) => {
    if (
      stopped ||
      !object(event.data) ||
      !["request", "discover"].includes(String(event.data.type))
    )
      return
    const value = event.data
    if (
      typeof value.requestId !== "string" ||
      !/^[a-z\d_-]{1,128}$/iu.test(value.requestId) ||
      typeof value.tokenId !== "string"
    )
      return
    if (value.type === "request" && !validAction(value.action)) return
    const requestId = value.requestId
    const current = store.getSnapshot()
    if (current.actor?.role !== "GM" || !current.ready || current.loading) return
    if (value.type === "request" && value.target !== current.actor.connectionId) return
    const actor = [current.actor, ...current.party].find(
      row => row.connectionId === event.connectionId,
    )
    const targetId = value.tokenId
    const item = current.items.find(row => row.id === targetId)
    const combatant = current.combatants.find(row =>
      item
        ? row.tokenId === targetId
        : isLssParticipant(row) &&
          row.id === targetId &&
          lssTarget(row, current.items) === targetId,
    )
    const profile =
      combatant ?? (item && (current.tokenProfiles[item.id] ?? readTokenProfile(item)))
    const health =
      object(value.action) &&
      ["health.damage", "health.heal"].includes(String(value.action.type))
    const combatActionAllowed =
      !!actor &&
      !!combatant &&
      (((health || validConditionAction(value.action)) &&
        canChangeHealth({ ...current, actor }, combatant)) ||
        (object(value.action) &&
          value.action.type === "initiative.roll" &&
          canRollInitiative({ ...current, actor }, combatant)))
    if (
      !actor ||
      (!item && !combatant) ||
      (item && (item.type !== "IMAGE" || !["CHARACTER", "MOUNT"].includes(item.layer))) ||
      (!combatActionAllowed &&
        actor.role !== "GM" &&
        (current.settings.gmMode ||
          (item && !item.visible) ||
          (profile && statsHidden({ ...current, actor }, profile, item)))) ||
      (!combatActionAllowed &&
        (combatant
          ? !canEdit(combatant, actor, current.settings)
          : actor.role !== "GM" &&
            current.settings.playerEdit === "own" &&
            item?.createdUserId !== actor.id)) ||
      !profile?.lss?.sync ||
      profile.lss.paused ||
      current.removedTokenIds?.includes(targetId) ||
      profile.lss.provider !== "character-api"
    ) {
      if (value.type === "request")
        void reply(requestId, event.connectionId, "Нет доступа к этому токену LSS.")
      return
    }
    const characterId = profile.lss.characterId.toLowerCase()
    if (
      value.type === "request" &&
      validConditionAction(value.action) &&
      value.expectedCharacterId !== characterId
    ) {
      void reply(
        requestId,
        event.connectionId,
        "Привязка персонажа изменилась. Выберите его заново.",
      )
      return
    }
    if (!options.approved(targetId, characterId)) {
      if (value.type === "request")
        void reply(
          requestId,
          event.connectionId,
          "Ведущий ещё не подтвердил привязку этого токена к LSS.",
        )
      return
    }
    const client = options.client()
    if (!client || !options.known(characterId)) {
      if (value.type === "request")
        void reply(
          requestId,
          event.connectionId,
          "Нет соединения с листом LSS. Откройте лист и проверьте подключение ведущего.",
        )
      return
    }
    if (value.type === "discover") {
      void OBR.broadcast
        .sendMessage(
          LSS_COMMAND_CHANNEL,
          {
            type: "available",
            requestId,
            requester: event.connectionId,
          },
          { destination: "ALL" },
        )
        .catch(() => undefined)
      return
    }
    const action = value.action as LssRequestedAction
    if (
      (action.type === "health.damage" || action.type === "health.heal") &&
      profile.lss.unavailable?.includes("hp")
    ) {
      void reply(
        requestId,
        event.connectionId,
        "ХП персонажа LSS недоступны. Проверьте данные в листе.",
      )
      return
    }
    if (options.supports?.(characterId, action.type) === false) {
      void reply(
        requestId,
        event.connectionId,
        "Это действие сейчас недоступно в листе LSS.",
      )
      return
    }
    const fingerprint = JSON.stringify([
      event.connectionId,
      value.tokenId,
      characterId,
      action,
    ])
    const previousResult = completed.get(requestId)
    const previousRequest = pending.get(requestId)
    if (previousResult || previousRequest) {
      const previousFingerprint =
        previousResult?.fingerprint ?? previousRequest?.fingerprint
      if (previousFingerprint !== fingerprint)
        void reply(
          requestId,
          event.connectionId,
          "Идентификатор действия уже использован.",
        )
      else if (previousResult)
        void reply(requestId, event.connectionId, previousResult.message)
      return
    }
    void OBR.broadcast
      .sendMessage(
        LSS_COMMAND_CHANNEL,
        {
          type: "result",
          requestId,
          requester: event.connectionId,
          status: "accepted",
        },
        { destination: "ALL" },
      )
      .catch(() => undefined)
    const previous = queues.get(characterId) ?? Promise.resolve()
    const task = previous
      .catch(() => undefined)
      .then(() =>
        execute(
          client,
          characterId,
          requestId,
          action,
          current.sceneKey,
          targetId,
          event.connectionId,
        ),
      )
    queues.set(characterId, task)
    pending.set(requestId, { fingerprint, task })
    void task
      .then(
        () => {
          completed.set(requestId, { fingerprint })
          return reply(requestId, event.connectionId)
        },
        error => {
          const message =
            error instanceof Error ? error.message : "Не удалось выполнить действие LSS."
          completed.set(requestId, { fingerprint, message })
          return reply(requestId, event.connectionId, message)
        },
      )
      .catch(() => undefined)
      .finally(() => {
        pending.delete(requestId)
        if (queues.get(characterId) === task) queues.delete(characterId)
        if (completed.size > 256) completed.delete(completed.keys().next().value!)
      })
  }
  const unsubscribe = listenForLssCommands(receive)
  return {
    reconcile,
    acknowledge: async (requestId: string) => {
      if (pending.has(requestId) || reconciling)
        throw new Error("Действие ещё проверяется. Дождитесь ответа LSS.")
      const journal = options.journal()
      if (!journal) throw new Error("Подключите комнату LSS, чтобы проверить действие.")
      const entry = journal.read().find(item => item.requestId === requestId)
      if (!entry) return
      const client = options.client()
      if (!client) throw new Error("Дождитесь подключения к LSS и проверьте лист.")
      let receipt: unknown
      try {
        receipt = await client.commandReceipt(entry.characterId, entry.requestId)
      } catch (error) {
        if (!(error instanceof LssApiError) || error.status !== 404)
          throw new Error("Не удалось проверить результат в LSS. Попробуйте позже.")
      }
      if (object(receipt) && ["queued", "claimed"].includes(String(receipt.phase)))
        throw new Error("Действие ещё выполняется в LSS. Дождитесь его завершения.")
      await journal.remove(requestId)
    },
    stop: () => {
      stopped = true
      unsubscribe()
    },
  }
}
