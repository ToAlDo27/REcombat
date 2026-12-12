import { PREFIX, type Snapshot } from "./types"
import { sheetId } from "./lssParticipants"
import { readTokenProfile } from "./tokenData"

const key = (roomId: string, gmId: string) =>
  `${PREFIX}/lss-bindings/v1/${encodeURIComponent(roomId)}/${encodeURIComponent(gmId)}`
const validId = (id: string) => /^[a-f\d]{24}$/iu.test(id)
export const LSS_BINDING_CHANGED = `${PREFIX}/lss-bindings-changed`

function read(roomId: string, gmId: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(roomId, gmId)) ?? "{}")
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    const entries = Object.entries(value).filter(
      ([token, character]) =>
        token.length > 0 &&
        token.length <= 200 &&
        typeof character === "string" &&
        validId(character),
    ) as [string, string][]
    return Object.fromEntries(entries)
  } catch {
    return {}
  }
}

/** Local GM approval prevents shared scene data from authorizing access to another sheet. */
export function isLssBindingApproved(
  roomId: string,
  gmId: string,
  tokenId: string,
  characterId: string,
): boolean {
  return read(roomId, gmId)[tokenId]?.toLowerCase() === characterId.toLowerCase()
}

/** Includes approved links edited on a token before it has joined combat. */
export function approvedMapLinks(snapshot: Snapshot, roomId: string, gmId: string) {
  const approvals = read(roomId, gmId)
  const links = new Map<string, string[]>()
  for (const item of snapshot.items) {
    if (
      !approvals[item.id] ||
      item.type !== "IMAGE" ||
      !["CHARACTER", "MOUNT"].includes(item.layer)
    )
      continue
    const id = sheetId(snapshot.tokenProfiles[item.id] ?? readTokenProfile(item))
    if (id && approvals[item.id].toLowerCase() === id)
      links.set(id, [...(links.get(id) ?? []), item.id])
  }
  return links
}

export async function approveLssBinding(
  roomId: string,
  gmId: string,
  tokenId: string,
  characterId: string | null,
) {
  if (!navigator.locks)
    throw new Error("Браузер не поддерживает безопасную привязку LSS.")
  if (!tokenId || tokenId.length > 200 || (characterId !== null && !validId(characterId)))
    throw new Error("Некорректная привязка персонажа LSS.")
  const storageKey = key(roomId, gmId)
  await navigator.locks.request(`${storageKey}/write`, async () => {
    const bindings = read(roomId, gmId)
    if (characterId) bindings[tokenId] = characterId.toLowerCase()
    else delete bindings[tokenId]
    try {
      localStorage.setItem(storageKey, JSON.stringify(bindings))
    } catch {
      throw new Error("Браузер заблокировал сохранение привязки LSS.")
    }
    window.dispatchEvent(new Event(LSS_BINDING_CHANGED))
  })
}
