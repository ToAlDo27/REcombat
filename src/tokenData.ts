import type { Item } from "@owlbear-rodeo/sdk"
import { normalizeLssLink } from "./lss"
import { AUTO_UNCONSCIOUS_ID, normalizeCondition } from "./conditions"
import {
  PREFIX,
  type Combatant,
  type TokenProfile,
  type TokenProfilePatch,
} from "./types"

export const TOKEN_DATA_KEY = `${PREFIX}/token`
export const TOKEN_CONDITIONS_KEY = `${PREFIX}/conditions`
const own = (value: object, key: string) =>
  Object.prototype.hasOwnProperty.call(value, key)
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const finite = (value: unknown, min: number, max = 1_000_000): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max

/** Reject invalid edits instead of silently storing a broken token card. */
export function normalizeTokenPatch(value: unknown): TokenProfilePatch | null {
  if (!record(value)) return null
  const result: TokenProfilePatch = {}
  if (own(value, "assignedOwnerId")) {
    if (
      value.assignedOwnerId !== null &&
      (typeof value.assignedOwnerId !== "string" ||
        !value.assignedOwnerId ||
        value.assignedOwnerId.length > 250)
    )
      return null
    result.assignedOwnerId = value.assignedOwnerId
  }
  if (own(value, "statsHidden")) {
    if (typeof value.statsHidden !== "boolean") return null
    result.statsHidden = value.statsHidden
  }
  if (own(value, "name")) {
    if (
      typeof value.name !== "string" ||
      !value.name.trim() ||
      value.name.trim().length > 200
    )
      return null
    result.name = value.name.trim()
  }
  for (const [key, min, max] of [
    ["hp", 0, 1_000_000],
    ["tempHp", 0, 1_000_000],
    ["maxHp", 1, 1_000_000],
    ["ac", 0, 10000],
    ["bonus", -10000, 10000],
  ] as const) {
    if (!own(value, key)) continue
    const field = value[key]
    if (!finite(field, min, max) || (key === "tempHp" && !Number.isInteger(field)))
      return null
    result[key] = field
  }
  if (own(value, "temporaryAc")) {
    const effect = value.temporaryAc
    if (effect === null) result.temporaryAc = null
    else {
      if (
        !record(effect) ||
        !finite(effect.value, 0, 40) ||
        !Number.isInteger(effect.value) ||
        !finite(effect.duration, 1, 1_000_000) ||
        !Number.isInteger(effect.duration) ||
        !finite(effect.remaining, 1, effect.duration) ||
        !Number.isInteger(effect.remaining)
      )
        return null
      result.temporaryAc = {
        value: effect.value,
        duration: effect.duration,
        remaining: effect.remaining,
      }
    }
  }
  if (own(value, "conditions")) {
    if (!Array.isArray(value.conditions) || value.conditions.length > 64) return null
    const effects = value.conditions.map(normalizeCondition)
    if (effects.some(effect => !effect)) return null
    const normalized = effects.filter(
      (effect): effect is NonNullable<typeof effect> => !!effect,
    )
    if (new Set(normalized.map(effect => effect.id)).size !== normalized.length)
      return null
    result.conditions = normalized
  }
  if (own(value, "initiative")) {
    if (value.initiative !== null && !finite(value.initiative, -1_000_000)) return null
    result.initiative = value.initiative
  }
  if (own(value, "faction")) {
    if (value.faction !== "pc" && value.faction !== "npc") return null
    result.faction = value.faction
  }
  if (own(value, "rollMode")) {
    if (
      value.rollMode !== null &&
      value.rollMode !== "normal" &&
      value.rollMode !== "advantage" &&
      value.rollMode !== "disadvantage"
    )
      return null
    result.rollMode = value.rollMode
  }
  if (own(value, "lss")) {
    if (value.lss === null) result.lss = null
    else {
      const link = normalizeLssLink(value.lss)
      if (!link) return null
      result.lss = link
    }
  }
  return result
}

export function normalizeTokenProfile(value: unknown): TokenProfile | null {
  const patch = normalizeTokenPatch(value)
  return patch &&
    typeof patch.name === "string" &&
    typeof patch.hp === "number" &&
    typeof patch.maxHp === "number" &&
    typeof patch.ac === "number" &&
    typeof patch.bonus === "number" &&
    patch.initiative !== undefined &&
    patch.faction
    ? ({ ...patch, hp: Math.min(patch.hp, patch.maxHp) } as TokenProfile)
    : null
}

export function storedTokenProfile(item: Item) {
  const stored = item.metadata?.[TOKEN_DATA_KEY]
  return record(stored) && stored.schema === 1 ? normalizeTokenProfile(stored) : null
}

export function readTokenProfile(
  item: Item,
  faction: TokenProfile["faction"] = "npc",
): TokenProfile {
  const profile = storedTokenProfile(item)
  const base: TokenProfile = profile ?? {
    name: (item.name || "Без имени").slice(0, 200),
    hp: 10,
    maxHp: 10,
    ac: 10,
    bonus: 0,
    initiative: null,
    faction,
  }
  const storedConditions = item.metadata?.[TOKEN_CONDITIONS_KEY]
  if (record(storedConditions) && storedConditions.schema === 1) {
    const normalized = normalizeTokenPatch({ conditions: storedConditions.effects })
    if (normalized?.conditions) return { ...base, conditions: normalized.conditions }
  }
  return base
}

export function tokenProfileFromCombatant(combatant: Combatant): TokenProfile {
  const { name, hp, maxHp, ac, bonus, initiative, faction, rollMode, lss } = combatant
  return {
    ...(combatant.statsHidden !== undefined
      ? { statsHidden: combatant.statsHidden }
      : {}),
    ...(combatant.assignedOwnerId !== undefined
      ? { assignedOwnerId: combatant.assignedOwnerId }
      : {}),
    name,
    hp,
    maxHp,
    ...(combatant.tempHp !== undefined ? { tempHp: combatant.tempHp } : {}),
    ac,
    ...(combatant.temporaryAc !== undefined
      ? { temporaryAc: combatant.temporaryAc ? { ...combatant.temporaryAc } : null }
      : {}),
    ...(combatant.conditions !== undefined
      ? { conditions: combatant.conditions.map(effect => ({ ...effect })) }
      : {}),
    bonus,
    initiative,
    faction,
    ...(rollMode !== undefined ? { rollMode } : {}),
    ...(lss !== undefined ? { lss: lss ? { ...lss } : null } : {}),
  }
}

export function tokenMetadata(profile: TokenProfile): TokenProfile & { schema: 1 } {
  const portable = { ...profile }
  delete portable.conditions
  return { schema: 1, ...portable }
}

/** A separate key lets older installed versions mirror HP/AC without removing effects. */
export function tokenConditionMetadata(profile: TokenProfile) {
  return {
    schema: 1,
    effects: (profile.conditions ?? []).filter(e => e.id !== AUTO_UNCONSCIOUS_ID),
  }
}
