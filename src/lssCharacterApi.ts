import type { LssStatus, TokenProfilePatch } from "./types"
import { readSheetStatuses, validLevel } from "./lssConditions"

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const characterId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f\d]{24}$/iu.test(value)
const bounded = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max

export type LssRosterEntry = { characterId: string; name: string }

/** Treat names as display text; only the character ID identifies a link. */
export function parseLssRoster(value: unknown): LssRosterEntry[] | null {
  if (
    !object(value) ||
    !Array.isArray(value.characters) ||
    value.characters.length > 1000
  )
    return null
  const entries = new Map<string, LssRosterEntry>()
  for (const candidate of value.characters) {
    if (
      !object(candidate) ||
      !characterId(candidate.characterId) ||
      typeof candidate.name !== "string"
    )
      return null
    const id = candidate.characterId.toLowerCase()
    if (entries.has(id)) return null
    entries.set(id, {
      characterId: id,
      name: candidate.name.trim().slice(0, 200) || "Без имени",
    })
  }
  return [...entries.values()]
}

export type CharacterSnapshotResult =
  | {
      status: "current"
      characterId: string
      version: number
      initiativeBonus?: number
      statuses?: LssStatus[]
      exhaustion?: number
      patch: Pick<TokenProfilePatch, "hp" | "maxHp" | "tempHp" | "ac">
      unavailable?: ("hp" | "tempHp" | "ac")[]
    }
  | { status: "stale" | "missing" | "invalid" }

/** Read the Character API snapshot, not the deprecated iframe SDK payload. */
export function parseCharacterSnapshot(value: unknown): CharacterSnapshotResult {
  if (!object(value)) return { status: "invalid" }
  if (value.freshness === "stale" || value.freshness === "missing")
    return { status: value.freshness }
  if (
    value.freshness !== "current" ||
    !characterId(value.characterId) ||
    typeof value.serverVersion !== "string" ||
    value.snapshotVersion !== value.serverVersion ||
    !object(value.snapshot) ||
    !characterId(value.snapshot.characterId) ||
    value.snapshot.characterId.toLowerCase() !== value.characterId.toLowerCase()
  )
    return { status: "invalid" }
  const version = Date.parse(value.serverVersion)
  const hp = object(value.snapshot.hp) ? value.snapshot.hp : {}
  const { current, max, temp } = hp
  const ac = value.snapshot.ac
  const bonus = value.snapshot.initiative
  const statuses = readSheetStatuses(value.snapshot.statuses)
  const exhaustion = value.snapshot.exhaustion
  if (!Number.isFinite(version)) return { status: "invalid" }
  const patch: Pick<TokenProfilePatch, "hp" | "maxHp" | "tempHp" | "ac"> = {}
  const unavailable: ("hp" | "tempHp" | "ac")[] = []
  if (bounded(current, 0, 1_000_000) && bounded(max, 1, 1_000_000) && current <= max) {
    patch.hp = current
    patch.maxHp = max
  } else unavailable.push("hp")
  if (bounded(temp, 0, 1_000_000) && Number.isInteger(temp)) patch.tempHp = temp
  else unavailable.push("tempHp")
  if (bounded(ac, 0, 40) && Number.isInteger(ac)) patch.ac = ac
  else unavailable.push("ac")
  return {
    status: "current",
    characterId: value.characterId.toLowerCase(),
    version,
    ...(statuses ? { statuses } : {}),
    ...(validLevel(exhaustion) ? { exhaustion } : {}),
    ...(bounded(bonus, -10000, 10000) && Number.isInteger(bonus)
      ? { initiativeBonus: bonus }
      : {}),
    patch,
    ...(unavailable.length ? { unavailable } : {}),
  }
}

/** Only a response to our own known initiative command is unambiguous. */
export function initiativeFromCharacterReceipt(
  value: unknown,
  expected: { requestId: string; characterId: string },
): number | null {
  if (
    !object(value) ||
    value.phase !== "rolled" ||
    value.requestId !== expected.requestId ||
    !characterId(value.characterId) ||
    !characterId(expected.characterId) ||
    value.characterId.toLowerCase() !== expected.characterId.toLowerCase() ||
    !object(value.roll) ||
    !object(value.roll.record)
  )
    return null
  const total = value.roll.record.total
  if (
    value.roll.record.visibility !== undefined &&
    value.roll.record.visibility !== "all"
  )
    return null
  return bounded(total, -1_000_000, 1_000_000) && Number.isInteger(total) ? total : null
}

/** Ignore unrelated or hidden rolls; never infer initiative from a bare d20 formula. */
export function parseCharacterInitiativeEvent(value: unknown): {
  id: string
  characterId: string
  total: number
} | null {
  if (
    !object(value) ||
    typeof value.id !== "string" ||
    !/^[a-z\d_-]{1,128}$/iu.test(value.id) ||
    !characterId(value.characterId) ||
    !object(value.roll) ||
    !object(value.roll.record)
  )
    return null
  const record = value.roll.record
  if (record.visibility !== undefined && record.visibility !== "all") return null
  const total = record.total
  if (!bounded(total, -1_000_000, 1_000_000) || !Number.isInteger(total)) return null
  const meta = object(record.meta) ? record.meta : {}
  const display = object(value.roll.display) ? value.roll.display : {}
  const kind = typeof meta.kind === "string" ? meta.kind.trim().toLowerCase() : ""
  const statKey =
    typeof meta.statKey === "string" ? meta.statKey.trim().toLowerCase() : ""
  if (["attack", "damage", "save", "spell"].includes(kind)) return null
  const label = [meta.title, record.label, display.title].find(
    entry =>
      typeof entry === "string" && /^(?:инициатива|initiative)$/iu.test(entry.trim()),
  )
  if (
    kind !== "initiative" &&
    kind !== "initiative.roll" &&
    statKey !== "initiative" &&
    !label
  )
    return null
  return { id: value.id, characterId: value.characterId.toLowerCase(), total }
}
