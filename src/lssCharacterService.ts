import OBR from "@owlbear-rodeo/sdk"
import {
  parseCharacterInitiativeEvent,
  parseCharacterSnapshot,
  parseLssRoster,
  type LssRosterEntry,
} from "./lssCharacterApi"
import { LssApiError, LssCharacterClient } from "./lssCharacterClient"
import { createCharacterSnapshotApplier } from "./lssCharacterSync"
import { applyLinkedInitiative } from "./lssIntegration"
import { LSS_LOCAL_CONTROL } from "./lssProtocol"
import { LssSessionVault } from "./lssSession"
import { startLssCommandServer } from "./lssCommandServer"
import { isLssBindingApproved, LSS_BINDING_CHANGED } from "./lssBindings"
import { readTokenProfile } from "./tokenData"
import { isLssParticipant, lssTarget, sheetId } from "./lssParticipants"
import {
  LssPendingJournal,
  LSS_PENDING_CHANGED,
  type LssPendingCommand,
} from "./lssPending"
import { LssContinuity } from "./lssContinuity"
import { createLssAutomation, LSS_AUTOMATION_CHANGED } from "./lssAutomation"
import type { CombatStore } from "./store"
import { startOwnBindingServer } from "./lssOwnBinding"

type LeaderLock = (
  name: string,
  signal: AbortSignal,
  run: () => Promise<void>,
) => Promise<void>

const browserLeader: LeaderLock = async (name, signal, run) => {
  if (!navigator.locks)
    throw new Error("Браузер не поддерживает безопасное подключение LSS.")
  await navigator.locks.request(name, { signal }, async () => {
    if (!signal.aborted) await run()
  })
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    if (signal.aborted) return resolve()
    let remaining = ms
    let timer = 0
    const step = () => {
      const interval = Math.min(remaining, 2_147_000_000)
      timer = window.setTimeout(() => {
        remaining -= interval
        if (remaining > 0) step()
        else done()
      }, interval)
    }
    function done() {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }
    signal.addEventListener("abort", done, { once: true })
    step()
  })

/** One local GM session receives LSS snapshots; scene journal shares them with players. */
export function startLssCharacterService(
  store: CombatStore,
  options: { fetcher?: typeof fetch; leader?: LeaderLock } = {},
): () => void {
  const cached = new Map<string, unknown>()
  // Only ids previously seen in this GM's authenticated LSS room, never names or sheet data.
  let members = new Set<string>()
  let present: Set<string> | null = null
  const automation = createLssAutomation(store)
  const approved = (tokenId: string, characterId: string) => {
    const current = store.getSnapshot()
    const actor = current.actor
    return (
      actor?.role === "GM" &&
      state === "connected" &&
      !current.removedTokenIds.includes(tokenId) &&
      (present
        ? present.has(characterId)
        : !current.combatants.some(
            row => sheetId(row) === characterId && row.lss?.paused,
          )) &&
      isLssBindingApproved(OBR.room.id, actor.id, tokenId, characterId)
    )
  }
  const applySnapshot = createCharacterSnapshotApplier(store, approved)
  // GET after a receipt and SSE can arrive out of order. Remember the latest
  // confirmed state for subsequent token placements, including sheet actions.
  const rememberSnapshot = (value: unknown) => {
    const parsed = parseCharacterSnapshot(value)
    if (parsed.status !== "current") return false
    const previous = parseCharacterSnapshot(cached.get(parsed.characterId))
    if (previous.status === "current" && previous.version > parsed.version) return false
    cached.set(parsed.characterId, value)
    return true
  }
  let controller: AbortController | undefined
  let activeVault: LssSessionVault | undefined
  let continuity: LssContinuity | undefined
  let roster: LssRosterEntry[] | null = null
  let fetchMissing: (() => void) | undefined
  let activeKey = ""
  let signature = ""
  let disposed = false
  let state: "connected" | "connecting" | "offline" = "offline"
  let stateMessage = ""
  const syncAutomation = () =>
    automation.sync(state === "connected" ? activeVault : undefined, roster, members)
  const journal = () => {
    const vault = activeVault
    const session = vault?.read()
    return vault && session ? new LssPendingJournal(vault.key, session.roomId) : null
  }
  const announce = () => {
    let pending: LssPendingCommand[] = []
    let pendingError = ""
    try {
      pending = journal()?.read() ?? []
    } catch {
      pendingError = "Не удалось прочитать ожидающие действия LSS."
    }
    void OBR.broadcast
      .sendMessage(
        LSS_LOCAL_CONTROL,
        {
          type: "status",
          state,
          message: stateMessage,
          pending,
          pendingError,
          rollGap: continuity?.read().gap ?? false,
        },
        { destination: "LOCAL" },
      )
      .catch(() => undefined)
  }
  const announceRoster = () => {
    void OBR.broadcast
      .sendMessage(
        LSS_LOCAL_CONTROL,
        { type: "roster", characters: roster, connected: state === "connected" },
        { destination: "LOCAL" },
      )
      .catch(() => undefined)
  }
  const status = (next: typeof state, message = "") => {
    if (state === next && stateMessage === message) return
    const changed = state !== next
    state = next
    stateMessage = message
    if (changed) {
      if (state !== "connected") {
        roster = null
        present = null
      }
      void syncAutomation()
      announceRoster()
    }
    announce()
  }
  const stop = () => {
    automation.stop()
    fetchMissing = undefined
    continuity?.disconnected()
    controller?.abort()
    controller = undefined
    activeVault = undefined
    activeKey = ""
    continuity = undefined
    members = new Set()
    present = null
    roster = null
    announceRoster()
    cached.clear()
    signature = ""
    status("offline")
  }
  const syncCached = () => {
    const current = store.getSnapshot()
    if (!current.ready || current.loading || current.pending || state !== "connected")
      return
    const next = JSON.stringify([
      current.sceneKey,
      current.combatants
        .filter(c => isLssParticipant(c) && lssTarget(c, current.items) === c.id)
        .map(c => [c.id, c.lss?.paused, approved(c.id, sheetId(c)!)]),
      current.items.map(item => {
        const combatant = current.combatants.find(row => row.tokenId === item.id)
        const link =
          combatant?.lss ??
          current.tokenProfiles[item.id]?.lss ??
          readTokenProfile(item).lss
        return [
          item.id,
          link,
          link?.characterId ? approved(item.id, link.characterId) : false,
        ]
      }),
    ])
    if (next === signature) return
    signature = next
    fetchMissing?.()
    for (const value of cached.values())
      void applySnapshot(value).catch(() =>
        status("offline", "Не удалось сохранить данные LSS в сцене."),
      )
  }
  const run = async (vault: LssSessionVault, signal: AbortSignal) => {
    const membershipKey = vault.key + "/members/v1/" + vault.read()?.roomId
    try {
      const saved = JSON.parse(localStorage.getItem(membershipKey) ?? "[]")
      if (Array.isArray(saved))
        members = new Set(
          saved.filter(id => typeof id === "string" && /^[a-f\d]{24}$/u.test(id)),
        )
    } catch {
      /* Without storage we can still track this connection. */
    }
    let failedAuth = false
    let lastReconcile = 0
    while (!signal.aborted) {
      const session = vault.read()
      if (!session) return
      continuity ??= new LssContinuity(vault.key, session.roomId)
      status("connecting")
      let accessToken = ""
      let live = false
      let retryMs = 3000
      const stream = new AbortController()
      const cancel = () => stream.abort()
      signal.addEventListener("abort", cancel, { once: true })
      let timer = 0
      let watchdog = 0
      let silent = false
      const expectFrame = () => {
        clearTimeout(watchdog)
        watchdog = window.setTimeout(() => {
          silent = true
          status("offline", "LSS не отвечает. Переподключаемся…")
          stream.abort()
        }, 75_000)
      }
      try {
        accessToken = await vault.accessToken()
        const expiresAt = vault.read()?.expiresAt ?? Date.now() + 60_000
        timer = window.setTimeout(cancel, Math.max(1000, expiresAt - Date.now() - 15_000))
        const client = new LssCharacterClient(
          session.roomId,
          async () => accessToken,
          options.fetcher,
        )
        cached.clear()
        signature = ""
        // A roster contains names only. Give SSE snapshots time to arrive before
        // requesting any missing data for imported sheets.
        const reading = new Set<string>()
        const needsSnapshot = (id: string) => {
          const current = store.getSnapshot()
          return (
            !stream.signal.aborted &&
            current.ready &&
            !current.loading &&
            !cached.has(id) &&
            roster?.some(entry => entry.characterId === id) &&
            current.combatants.some(
              row =>
                sheetId(row) === id &&
                !!lssTarget(row, current.items) &&
                approved(lssTarget(row, current.items)!, id),
            )
          )
        }
        const readMissing = async (id: string) => {
          reading.add(id)
          try {
            await wait(250, stream.signal)
            if (!needsSnapshot(id)) return
            const value = await client.character(id, stream.signal)
            if (!needsSnapshot(id)) return
            const parsed = parseCharacterSnapshot(value)
            if (parsed.status !== "current" || parsed.characterId !== id) {
              status("connected", "Ждём актуальные показатели из листа LSS.")
              return
            }
            if (rememberSnapshot(value)) await applySnapshot(value)
          } catch {
            if (needsSnapshot(id))
              status(
                "connected",
                "Не удалось получить показатели. Откройте лист LSS и проверьте связь.",
              )
          } finally {
            reading.delete(id)
          }
        }
        fetchMissing = () => {
          for (const { characterId: id } of roster ?? [])
            if (!reading.has(id) && needsSnapshot(id)) void readMissing(id)
        }
        expectFrame()
        await client.events(async event => {
          if (signal.aborted || stream.signal.aborted) return
          expectFrame()
          if (!live) {
            live = true
            lastReconcile = 0
            continuity?.connected()
          }
          status("connected")
          failedAuth = false
          if (Date.now() - lastReconcile >= 15_000) {
            lastReconcile = Date.now()
            void commands
              .reconcile()
              .catch(() =>
                status("connected", "Не удалось проверить ожидающие действия LSS."),
              )
          }
          if (event.type === "roster") {
            const parsed = parseLssRoster(event.data)
            if (parsed) {
              roster = parsed
              const ids = new Set(parsed.map(entry => entry.characterId))
              present = ids
              members = new Set(
                [...Array.from(members).filter(id => !ids.has(id)), ...ids].slice(-2000),
              )
              try {
                localStorage.setItem(membershipKey, JSON.stringify([...members]))
              } catch {
                /* Keep this connection's in-memory membership. */
              }
              for (const id of cached.keys()) if (!ids.has(id)) cached.delete(id)
              announceRoster()
              // Preserve event order when an initiative roll immediately follows a join.
              await syncAutomation()
              if (signal.aborted || stream.signal.aborted) return
              syncCached()
              fetchMissing?.()
            } else {
              roster = null
              void syncAutomation()
              announceRoster()
              status("connected", "Не удалось прочитать список персонажей LSS.")
            }
          } else if (event.type === "character") {
            const parsed = parseCharacterSnapshot(event.data)
            if (parsed.status === "current") {
              if (present && !present.has(parsed.characterId)) {
                // A new sheet can arrive just ahead of its first roster. Never
                // cache delayed events for a sheet already known to have left.
                if (!members.has(parsed.characterId)) rememberSnapshot(event.data)
                return
              }
              if (rememberSnapshot(event.data)) await applySnapshot(event.data)
            } else if (parsed.status === "stale" || parsed.status === "missing") {
              status(
                "connected",
                "Для одного из персонажей LSS пока не прислал актуальные данные.",
              )
            } else status("connected", "Данные LSS не подходят для показателей токена.")
          } else if (event.type === "roll") {
            const roll = parseCharacterInitiativeEvent(event.data)
            if (roll && (!present || present.has(roll.characterId)))
              await applyLinkedInitiative(
                store,
                roll.characterId,
                roll.total,
                `lss-api-roll:${roll.id}`,
                false,
                "character-api",
                approved,
              )
          }
        }, stream.signal)
        if (!signal.aborted && !stream.signal.aborted)
          status("offline", "Поток LSS прерван. Переподключаемся…")
      } catch (error) {
        if (signal.aborted) return
        if (
          error instanceof LssApiError &&
          error.status === 401 &&
          !failedAuth &&
          accessToken
        ) {
          failedAuth = true
          try {
            await vault.accessToken(accessToken)
            continue
          } catch (refreshError) {
            if (refreshError instanceof LssApiError && refreshError.status === 429) {
              retryMs = Math.max(retryMs, refreshError.retryAfterMs ?? 15_000)
              status("offline", "LSS попросил подождать перед обновлением доступа.")
            } else
              status(
                "offline",
                "Не удалось обновить доступ к LSS. Подключите комнату заново.",
              )
          }
        } else if (!stream.signal.aborted) {
          if (error instanceof LssApiError && error.status === 429) {
            retryMs = Math.max(retryMs, error.retryAfterMs ?? 15_000)
            status("offline", "LSS ограничил запросы. Подождите переподключения…")
          } else status("offline", "Нет соединения с LSS. Проверяем подключение…")
        }
      } finally {
        if (live) {
          continuity?.disconnected()
          announce()
        }
        clearTimeout(timer)
        clearTimeout(watchdog)
        signal.removeEventListener("abort", cancel)
        stream.abort()
      }
      if (silent && !signal.aborted)
        status("offline", "LSS не отвечает. Переподключаемся…")
      if (!signal.aborted) await wait(retryMs, signal)
    }
  }
  const check = () => {
    if (disposed) return
    const current = store.getSnapshot()
    const actor = current.actor
    if (actor?.role !== "GM" || !OBR.room.id) {
      if (activeKey) stop()
      return
    }
    const vault = new LssSessionVault(OBR.room.id, actor.id, undefined, options.fetcher)
    const session = vault.read()
    const key = session ? `${vault.key}/${session.roomId}` : ""
    if (key !== activeKey) {
      if (activeKey) stop()
      if (key) {
        activeKey = key
        activeVault = vault
        controller = new AbortController()
        const own = controller
        status("connecting")
        void (options.leader ?? browserLeader)(`${vault.key}/stream`, own.signal, () =>
          run(vault, own.signal),
        ).catch(() => {
          if (!own.signal.aborted)
            status("offline", "Не удалось запустить подключение LSS.")
        })
      }
    }
    void syncAutomation()
    syncCached()
  }
  const receive = (event: { connectionId: string; data: unknown }) => {
    const actor = store.getSnapshot().actor
    if (
      !actor ||
      event.connectionId !== actor.connectionId ||
      !event.data ||
      typeof event.data !== "object"
    )
      return
    const data = event.data as { type?: unknown; requestId?: unknown }
    const type = data.type
    if (type === "query") announce()
    if (type === "query-roster") announceRoster()
    if (type === "ack-roll-gap") {
      continuity?.acknowledge()
      announce()
    }
    if (type === "reconcile") void commands.reconcile().catch(() => announce())
    if (type === "ack-pending" && typeof data.requestId === "string")
      void commands
        .acknowledge(data.requestId)
        .then(announce)
        .catch(error =>
          status(
            state,
            error instanceof Error ? error.message : "Не удалось проверить действие LSS.",
          ),
        )
    if (type === "changed") {
      stop()
      check()
    }
  }
  const unsubscribe = store.subscribe(check)
  const unbroadcast = OBR.broadcast.onMessage(LSS_LOCAL_CONTROL, receive)
  const stopOwnBinding = startOwnBindingServer(store, (token, character) =>
    approved(token, character),
  )
  const commands = startLssCommandServer({
    store,
    known: id => cached.has(id),
    supports: (id, action) => {
      const value = cached.get(id)
      if (
        !value ||
        typeof value !== "object" ||
        !("actions" in value) ||
        !Array.isArray(value.actions)
      )
        return undefined
      return value.actions.includes(action)
    },
    approved,
    applySnapshot: async value => {
      const parsed = parseCharacterSnapshot(value)
      if (
        state !== "connected" ||
        parsed.status !== "current" ||
        (present && !present.has(parsed.characterId)) ||
        !rememberSnapshot(value)
      )
        return 0
      return applySnapshot(value)
    },
    journal,
    report: message => {
      void OBR.notification.show(message, "WARNING").catch(() => undefined)
    },
    client: () => {
      const vault = activeVault
      const session = vault?.read()
      return state === "connected" && vault && session
        ? new LssCharacterClient(
            session.roomId,
            rejectedToken => vault.accessToken(rejectedToken),
            options.fetcher,
          )
        : null
    },
  })
  window.addEventListener("storage", check)
  window.addEventListener(LSS_AUTOMATION_CHANGED, check)
  window.addEventListener(LSS_BINDING_CHANGED, check)
  window.addEventListener(LSS_PENDING_CHANGED, announce)
  check()
  return () => {
    disposed = true
    unsubscribe()
    unbroadcast()
    commands.stop()
    stopOwnBinding()
    window.removeEventListener("storage", check)
    window.removeEventListener(LSS_AUTOMATION_CHANGED, check)
    window.removeEventListener(LSS_BINDING_CHANGED, check)
    window.removeEventListener(LSS_PENDING_CHANGED, announce)
    stop()
  }
}
