import OBR from "@owlbear-rodeo/sdk"
import type { LssRosterEntry } from "./lssCharacterApi"
import { isLssBindingApproved } from "./lssBindings"
import { lssTarget, sheetId } from "./lssParticipants"
import { LSS_INVITATION } from "./lssProtocol"
import type { LssSessionVault } from "./lssSession"
import type { CombatStore } from "./store"

export type LssAutomation = { importNew: boolean; showCode: boolean }
export const LSS_AUTOMATION_CHANGED = "recombat-lss-automation"
const prefKey = (vaultKey: string) => vaultKey + "/automation/v1"

/** Only new connections default to sharing. Existing GMs keep their prior manual workflow
 * until they explicitly enable these options in their own browser. */
export function readAutomation(vaultKey: string, newConnection = false): LssAutomation {
  try {
    const raw = localStorage.getItem(prefKey(vaultKey))
    if (raw === null) return { importNew: newConnection, showCode: newConnection }
    const value = JSON.parse(raw)
    return { importNew: value?.importNew === true, showCode: value?.showCode === true }
  } catch {
    return { importNew: false, showCode: false }
  }
}

export function saveAutomation(vaultKey: string, options: LssAutomation) {
  try {
    localStorage.setItem(
      prefKey(vaultKey),
      JSON.stringify({
        importNew: options.importNew,
        showCode: options.showCode,
      }),
    )
  } catch {
    throw new Error("Браузер заблокировал сохранение настроек LSS.")
  }
  window.dispatchEvent(new Event(LSS_AUTOMATION_CHANGED))
}

export function validInvite(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 100 &&
    !/[\s\p{Cc}]/u.test(value)
  )
}

type Batch = {
  vault: LssSessionVault
  sceneKey: string
  roster: LssRosterEntry[]
  importNew: boolean
}

/** Only the local GM that owns the live stream can import or announce a code. */
export function createLssAutomation(store: CombatStore) {
  let batch: Batch | undefined
  let queue = Promise.resolve()
  let invitation = ""
  let recipients = ""
  let pulse: number | undefined
  let stopInvites: (() => void) | undefined
  const send = () => {
    void OBR.broadcast
      .sendMessage(
        LSS_INVITATION,
        { type: "invite", code: invitation },
        { destination: "REMOTE" },
      )
      .catch(() => undefined)
  }
  const offer = (code: string) => {
    const players = code
      ? store
          .getSnapshot()
          .party.filter(row => row.role === "PLAYER")
          .map(row => row.connectionId)
          .sort()
          .join(",")
      : ""
    if (code === invitation && players === recipients) return
    const previouslyShared = !!invitation
    invitation = code
    recipients = players
    if (code) {
      stopInvites ??= OBR.broadcast.onMessage(LSS_INVITATION, event => {
        if ((event.data as { type?: unknown } | null)?.type !== "query") return
        const current = store.getSnapshot()
        if (
          invitation &&
          current.actor?.role === "GM" &&
          current.party.some(
            row => row.role === "PLAYER" && row.connectionId === event.connectionId,
          )
        )
          send()
      })
    } else {
      stopInvites?.()
      stopInvites = undefined
    }
    // Let stale codes expire if a background frame exits without a final message.
    window.clearInterval(pulse)
    if (players) pulse = window.setInterval(send, 50_000)
    if (players || (previouslyShared && !code)) send()
  }
  const stop = () => {
    batch = undefined
    offer("")
  }
  const sync = (
    vault: LssSessionVault | undefined,
    roster: LssRosterEntry[] | null,
    knownMembers: ReadonlySet<string>,
  ) => {
    const current = store.getSnapshot()
    const session = vault?.read()
    if (
      !vault ||
      !session ||
      current.actor?.role !== "GM" ||
      session.gmId !== current.actor.id ||
      session.externalRoomId !== OBR.room.id
    ) {
      stop()
      return
    }
    const options = readAutomation(vault.key)
    const code = session.roomCode
    offer(
      options.showCode &&
        validInvite(code) &&
        code !== session.accessToken &&
        code !== session.refreshToken
        ? code
        : "",
    )
    if (!roster || !current.ready || current.loading) {
      batch = undefined
      return
    }
    if (
      batch?.vault === vault &&
      batch.sceneKey === current.sceneKey &&
      batch.importNew === options.importNew &&
      batch.roster === roster
    )
      return queue
    if (current.pending) return
    const job = {
      vault,
      sceneKey: current.sceneKey,
      roster,
      importNew: options.importNew,
    }
    batch = job
    const active = () => {
      const next = store.getSnapshot()
      return (
        batch === job &&
        next.ready &&
        !next.loading &&
        next.sceneKey === job.sceneKey &&
        next.actor?.role === "GM" &&
        next.actor.id === session.gmId &&
        vault.read()?.roomId === session.roomId
      )
    }
    queue = queue
      .then(async () => {
        if (!active()) return
        // Only a full authenticated roster can pause a known member. A lost
        // stream or an unrelated GM's empty room must never change this scene.
        const present = new Set(roster.map(entry => entry.characterId))
        for (const { id } of store.getSnapshot().combatants) {
          if (!active()) return
          const next = store.getSnapshot()
          const row = next.combatants.find(c => c.id === id)
          const characterId = sheetId(row)
          if (
            !row ||
            !characterId ||
            row.lss?.paused ||
            present.has(characterId) ||
            !knownMembers.has(characterId)
          )
            continue
          const target = lssTarget(row, next.items)
          if (
            !target ||
            !isLssBindingApproved(OBR.room.id, session.gmId, target, characterId)
          )
            continue
          await store.dispatch({ kind: "lssState", id, characterId, mode: "pause" })
        }
        if (job.importNew && active())
          await store.importLssCharacters(roster, {
            active: () => active() && readAutomation(vault.key).importNew,
          })
      })
      .catch(() => {
        if (active())
          void OBR.notification
            .show(
              "Не удалось обновить состав. Проверьте раздел Long Story Short и подключение к сцене.",
              "WARNING",
            )
            .catch(() => undefined)
      })
    return queue
  }
  return { sync, stop }
}
