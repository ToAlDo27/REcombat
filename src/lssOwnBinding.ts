import OBR from "@owlbear-rodeo/sdk"
import { PREFIX, type Snapshot } from "./types"
import type { CombatStore } from "./store"
import { isLssParticipant, sheetId } from "./lssParticipants"
import { readTokenProfile } from "./tokenData"

const channel = PREFIX + "/lss-own-binding/v1"

/** Only the assigned player can place their own, GM-approved sheet on their own token. */
export function ownBindingTarget(
  snapshot: Snapshot,
  actorId: string,
  rowId: string,
  tokenId: string,
) {
  const row = snapshot.combatants.find(c => c.id === rowId)
  const item = snapshot.items.find(
    t =>
      t.id === tokenId &&
      t.visible &&
      t.type === "IMAGE" &&
      ["CHARACTER", "MOUNT"].includes(t.layer),
  )
  if (
    !row ||
    !isLssParticipant(row) ||
    row.assignedOwnerId !== actorId ||
    row.lss?.paused ||
    !item ||
    (row.tokenId && snapshot.items.some(t => t.id === row.tokenId))
  )
    return null
  const existing = snapshot.combatants.find(c => c.tokenId === tokenId)
  const profile = existing ?? snapshot.tokenProfiles[tokenId] ?? readTokenProfile(item)
  if (
    (profile.assignedOwnerId ?? item.createdUserId) !== actorId ||
    (profile.lss && sheetId(profile) !== sheetId(row))
  )
    return null
  return { row, item, characterId: sheetId(row)! }
}

export function requestOwnBinding(snapshot: Snapshot, rowId: string, tokenId: string) {
  const actor = snapshot.actor
  if (
    !actor ||
    actor.role !== "PLAYER" ||
    !ownBindingTarget(snapshot, actor.id, rowId, tokenId)
  )
    return Promise.reject(
      new Error("Выберите свой свободный токен и назначенный вам лист LSS."),
    )
  const gm = snapshot.party
    .filter(p => p.role === "GM")
    .sort((a, b) => a.connectionId.localeCompare(b.connectionId))[0]
  if (!gm) return Promise.reject(new Error("Мастер должен быть в комнате."))
  const id = crypto.randomUUID()
  return new Promise<void>((resolve, reject) => {
    const stop = OBR.broadcast.onMessage(channel, event => {
      const data = event.data as { type?: string; id?: string; message?: string } | null
      if (
        event.connectionId !== gm.connectionId ||
        data?.type !== "result" ||
        data.id !== id
      )
        return
      finish(data.message)
    })
    const timer = window.setTimeout(
      () => finish("Мастер не ответил. Проверьте привязку перед повтором."),
      15000,
    )
    function finish(message?: string) {
      window.clearTimeout(timer)
      stop()
      if (message) reject(new Error(message))
      else resolve()
    }
    void OBR.broadcast
      .sendMessage(
        channel,
        {
          type: "bind",
          id,
          target: gm.connectionId,
          scene: snapshot.sceneKey,
          rowId,
          tokenId,
        },
        { destination: "REMOTE" },
      )
      .catch(() => finish("Не удалось отправить запрос мастеру."))
  })
}

export function startOwnBindingServer(
  store: CombatStore,
  approved: (target: string, character: string) => boolean,
) {
  let queue = Promise.resolve()
  const seen = new Set<string>()
  return OBR.broadcast.onMessage(channel, event => {
    const data = event.data as {
      type?: string
      id?: string
      target?: string
      scene?: string
      rowId?: string
      tokenId?: string
    } | null
    const state = store.getSnapshot()
    if (
      !data ||
      data.type !== "bind" ||
      typeof data.id !== "string" ||
      !/^[a-f0-9-]{36}$/i.test(data.id) ||
      typeof data.rowId !== "string" ||
      typeof data.tokenId !== "string" ||
      state.actor?.role !== "GM" ||
      data.target !== state.actor.connectionId ||
      seen.has(data.id)
    )
      return
    const id = data.id,
      rowId = data.rowId,
      tokenId = data.tokenId
    seen.add(id)
    if (seen.size > 1000) seen.delete(seen.values().next().value!)
    queue = queue
      .then(async () => {
        let message: string | undefined
        try {
          const current = store.getSnapshot()
          const actor = current.party.find(
            p => p.connectionId === event.connectionId && p.role === "PLAYER",
          )
          const target = actor && ownBindingTarget(current, actor.id, rowId, tokenId)
          if (
            !current.ready ||
            current.loading ||
            current.sceneKey !== data.scene ||
            !target ||
            !approved(target.row.id, target.characterId)
          )
            throw new Error("Привязка недоступна. Проверьте назначение листа и токен.")
          await store.bindLssToken(tokenId, {
            characterId: target.characterId,
            name: target.row.name,
          })
        } catch (error) {
          message = error instanceof Error ? error.message : "Не удалось привязать лист."
        }
        await OBR.broadcast
          .sendMessage(
            channel,
            { type: "result", id, ...(message ? { message } : {}) },
            { destination: "REMOTE" },
          )
          .catch(() => undefined)
      })
      .catch(() => undefined)
  })
}
