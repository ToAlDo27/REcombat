import OBR, { isImage, type Item } from "@owlbear-rodeo/sdk"
import { isLssBindingApproved } from "./lssBindings"
import { isLssParticipant, lssParticipantId, sheetId } from "./lssParticipants"
import { LssSessionVault } from "./lssSession"
import type { CombatStore } from "./store"
import { readTokenProfile } from "./tokenData"
import { PREFIX } from "./types"

type Choice = { digest: string; name: string }
export const INVENTORY_CHANGED = PREFIX + "/lss-inventory-changed"

// The SDK exposes an image URL, not a persistent inventory item id. Never put it in the journal.
export function inventoryKey(gmId: string) {
  const vault = new LssSessionVault(OBR.room.id, gmId)
  const session = vault.read()
  return session ? vault.key + "/inventory/" + session.roomId : ""
}

export function inventoryChoices(key: string): Record<string, Choice> {
  if (!key) return {}
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? "{}")
    if (!data || typeof data !== "object" || Array.isArray(data)) return {}
    return Object.fromEntries(
      Object.entries(data).filter(
        ([id, value]) =>
          /^[a-f\d]{24}$/u.test(id) &&
          typeof value?.digest === "string" &&
          /^[a-f\d]{64}$/u.test(value.digest) &&
          typeof value?.name === "string" &&
          value.name.length <= 160,
      ),
    )
  } catch {
    return {}
  }
}

async function digest(url: string) {
  if (!url || !/^https:\/\//iu.test(url)) return ""
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("")
}

export async function chooseInventoryImage(
  store: CombatStore,
  characterId: string,
  clear = false,
) {
  const { actor, sceneKey } = store.getSnapshot()
  if (actor?.role !== "GM") throw new Error("Выбрать изображение может только ведущий.")
  const key = inventoryKey(actor.id)
  if (!key) throw new Error("Сначала подключите комнату LSS.")
  let choice: Choice | undefined
  if (!clear) {
    if (
      !isLssBindingApproved(
        OBR.room.id,
        actor.id,
        lssParticipantId(characterId),
        characterId,
      )
    )
      throw new Error("Сначала подтвердите синхронизацию в разделе Long Story Short.")
    const [image] = await OBR.assets.downloadImages(false, undefined, "CHARACTER")
    if (!image) return
    const hash = await digest(image.image?.url)
    if (!hash || !["CHARACTER", "MOUNT"].includes(image.type))
      throw new Error("Выберите изображение персонажа из инвентаря Owlbear.")
    choice = { digest: hash, name: image.name.trim().slice(0, 160) || "Без имени" }
  }
  await navigator.locks.request(key + "/write", async () => {
    const current = store.getSnapshot()
    if (
      !current.ready ||
      current.sceneKey !== sceneKey ||
      current.actor?.id !== actor.id ||
      current.actor.role !== "GM" ||
      inventoryKey(actor.id) !== key ||
      !current.combatants.some(
        row => isLssParticipant(row) && sheetId(row) === characterId,
      )
    )
      throw new Error("Комната или участник изменились. Повторите выбор.")
    const choices = inventoryChoices(key)
    if (choice) {
      const { digest: hash } = choice
      if (
        Object.entries(choices).some(
          ([id, item]) => id !== characterId && item.digest === hash,
        )
      )
        throw new Error(
          "У другого персонажа уже выбрано это изображение. Для копий используйте ПКМ на карте.",
        )
      choices[characterId] = choice
    } else delete choices[characterId]
    localStorage.setItem(key, JSON.stringify(choices))
    window.dispatchEvent(new Event(INVENTORY_CHANGED))
  })
}

function imageUrl(item: Item) {
  return isImage(item) && ["CHARACTER", "MOUNT"].includes(item.layer)
    ? item.image?.url
    : undefined
}

/** Observe new GM placements even while the panel is closed. Existing scene items are never guessed. */
export function startLssInventory(store: CombatStore) {
  let previous: Set<string> | undefined
  let scene = ""
  let stopped = false
  let previousItems: Item[] | undefined
  const onPlacement = async (item: Item, sceneKey: string, gmId: string, key: string) => {
    const url = imageUrl(item)
    if (!url || item.createdUserId !== gmId) return
    const hash = await digest(url)
    const current = store.getSnapshot()
    if (
      stopped ||
      !hash ||
      !current.ready ||
      current.loading ||
      current.sceneKey !== sceneKey ||
      current.actor?.role !== "GM" ||
      current.actor.id !== gmId ||
      inventoryKey(gmId) !== key
    )
      return
    const matches = Object.entries(inventoryChoices(key)).filter(
      ([, choice]) => choice.digest === hash,
    )
    if (matches.length !== 1) return
    const id = matches[0][0]
    const participant = current.combatants.find(
      row => isLssParticipant(row) && sheetId(row) === id,
    )
    if (
      !participant ||
      participant.lss?.paused ||
      !isLssBindingApproved(OBR.room.id, gmId, participant.id, id) ||
      current.combatants.some(row => row.tokenId === item.id) ||
      (participant.tokenId &&
        current.items.some(other => other.id === participant.tokenId))
    )
      return
    const copies = current.items.filter(other => imageUrl(other) === url)
    const target = copies.find(other => other.id === item.id)
    if (
      !target ||
      target.createdUserId !== gmId ||
      (current.tokenProfiles[item.id] ?? readTokenProfile(target)).lss
    )
      return
    if (copies.length > 1) {
      if (copies[copies.length - 1]?.id === item.id)
        await OBR.notification.show(
          "На карте несколько одинаковых изображений. Выберите токен через ПКМ → Привязать персонажа LSS.",
          "INFO",
        )
      return
    }
    await store.bindLssToken(item.id, { characterId: id, name: participant.name })
  }
  const check = () => {
    const state = store.getSnapshot()
    const { actor, items, sceneKey } = state
    if (!state.ready || state.loading || actor?.role !== "GM") {
      previous = undefined
      previousItems = undefined
      return
    }
    if (previousItems === items && sceneKey === scene) return
    previousItems = items
    const before = scene === sceneKey ? previous : undefined
    scene = sceneKey
    previous = new Set(items.map(item => item.id))
    if (!before) return
    const added = items.filter(item => !before.has(item.id) && imageUrl(item))
    if (!added.length) return
    const key = inventoryKey(actor.id)
    if (!key || !Object.keys(inventoryChoices(key)).length) return
    for (const item of added)
      void onPlacement(item, sceneKey, actor.id, key).catch(() =>
        OBR.notification.show(
          "Не удалось привязать персонажа LSS. Выберите токен через ПКМ.",
          "WARNING",
        ),
      )
  }
  const stop = store.subscribe(check)
  check()
  return () => {
    stopped = true
    stop()
  }
}
