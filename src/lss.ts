import type { LssLink } from "./types"

import { readSheetStatuses, validLevel } from "./lssConditions"

export const LSS_ORIGIN = "https://longstoryshort.app"
export const LSS_DND_MANIFEST = "https://bridge.longstoryshort.app/dnd/obr/manifest.json"
export const LSS_VORTEX_MANIFEST =
  "https://bridge.longstoryshort.app/vortex/obr/manifest.json"

const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(id)

/** Accept only actual LSS character pages or a character ID, never arbitrary embeds. */
export function normalizeLssLink(value: unknown): LssLink | null {
  let input: unknown = value
  let sync = true
  let provider: LssLink["provider"]
  let paused = false
  let initiativeBonus: number | undefined
  let statuses: LssLink["statuses"]
  let exhaustion: number | undefined
  let snapshotVersion: number | undefined
  let unavailable: LssLink["unavailable"]
  let expectedId: unknown
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    input = record.url || record.characterId
    expectedId = record.characterId
    sync = record.sync !== false
    if (record.sync !== undefined && typeof record.sync !== "boolean") return null
    if (record.provider !== undefined && record.provider !== "character-api") return null
    provider = record.provider as LssLink["provider"]
    if (provider === "character-api" && sync) {
      statuses = readSheetStatuses(record.statuses, true)
      if (validLevel(record.exhaustion)) exhaustion = record.exhaustion
    }
    paused = provider === "character-api" && sync && record.paused === true
    if (
      provider === "character-api" &&
      typeof record.initiativeBonus === "number" &&
      Number.isSafeInteger(record.initiativeBonus) &&
      Math.abs(record.initiativeBonus) <= 10000
    )
      initiativeBonus = record.initiativeBonus
    if (
      record.snapshotVersion !== undefined &&
      (typeof record.snapshotVersion !== "number" ||
        !Number.isSafeInteger(record.snapshotVersion) ||
        record.snapshotVersion < 0)
    )
      return null
    snapshotVersion = record.snapshotVersion as number | undefined
    if (record.unavailable !== undefined) {
      if (
        !Array.isArray(record.unavailable) ||
        record.unavailable.some(field => !["hp", "tempHp", "ac"].includes(field))
      )
        return null
      unavailable = [...new Set(record.unavailable)] as LssLink["unavailable"]
    }
  }
  if (typeof input !== "string") return null
  input = input.trim()
  let characterId: string
  if (validId(input)) characterId = input
  else {
    try {
      const url = new URL(input as string)
      if (url.origin !== LSS_ORIGIN || url.username || url.password) return null
      const match = url.pathname.match(
        /^\/(?:iframe\/)?characters\/(?:digital|builder)\/([^/]+)\/?$/,
      )
      if (!match) return null
      characterId = decodeURIComponent(match[1])
      if (!validId(characterId)) return null
    } catch {
      return null
    }
  }
  if (expectedId !== undefined && expectedId !== characterId) return null
  return {
    characterId,
    url: `${LSS_ORIGIN}/characters/digital/${characterId}/`,
    sync,
    ...(provider ? { provider } : {}),
    ...(statuses ? { statuses } : {}),
    ...(exhaustion !== undefined ? { exhaustion } : {}),
    ...(paused ? { paused: true } : {}),
    ...(initiativeBonus !== undefined ? { initiativeBonus } : {}),
    ...(snapshotVersion !== undefined ? { snapshotVersion } : {}),
    ...(unavailable?.length ? { unavailable } : {}),
  }
}

export function lssFrameUrl(link: LssLink): string {
  const safe = normalizeLssLink(link)
  return safe
    ? `${LSS_ORIGIN}/iframe/characters/digital/${safe.characterId}/`
    : `${LSS_ORIGIN}/iframe/characters/list/`
}
