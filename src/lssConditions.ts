import { CONDITIONS } from "./conditions"
import type {
  ConditionEffect,
  ConditionId,
  LssConditionId,
  LssLink,
  LssStatus,
  TokenProfile,
} from "./types"

export type LssConditionAction =
  | { type: "condition.add" | "condition.remove"; condition: LssConditionId }
  | { type: "exhaustion.set"; value: number }

export const isSheetCondition = (id: unknown): id is LssConditionId =>
  id !== "exhaustion" && id !== "cursed" && CONDITIONS.some(row => row.id === id)
export const validLevel = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 6

/** Ignore display labels, arbitrary effect text and icons. A missing or malformed
 * list must not be interpreted as a request to clear existing conditions. */
export function readSheetStatuses(
  value: unknown,
  compact = false,
): LssStatus[] | undefined {
  if (!Array.isArray(value)) return
  const found = new Map<LssConditionId, LssStatus>()
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string") return
    if (!compact && entry.kind === "effect") continue
    if (!compact && entry.kind !== "condition") return
    if (!isSheetCondition(entry.id)) continue
    if (entry.locked !== undefined && typeof entry.locked !== "boolean") return
    const locked = entry.locked || found.get(entry.id)?.locked
    found.set(entry.id, { id: entry.id, ...(locked ? { locked: true } : {}) })
  }
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id, "en"))
}

export function publishesCondition(link: LssLink | null | undefined, id: ConditionId) {
  return (
    !!link?.sync &&
    link.provider === "character-api" &&
    (id === "exhaustion"
      ? link.exhaustion !== undefined
      : isSheetCondition(id) && link.statuses !== undefined)
  )
}
export function lockedCondition(
  link: Pick<LssLink, "statuses"> | null | undefined,
  id: ConditionId,
) {
  return !!link?.statuses?.some(s => s.id === id && s.locked)
}
export function conditionAction(
  id: ConditionId,
  active: boolean,
  level?: number,
): LssConditionAction {
  if (id === "exhaustion")
    return { type: "exhaustion.set", value: active ? level ?? 1 : 0 }
  if (!isSheetCondition(id)) throw new Error("Это состояние хранится только в REcombat.")
  return { type: active ? "condition.add" : "condition.remove", condition: id }
}

export function validConditionAction(value: unknown): value is LssConditionAction {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    !("type" in value)
  )
    return false
  if (value.type === "exhaustion.set") return "value" in value && validLevel(value.value)
  return (
    (value.type === "condition.add" || value.type === "condition.remove") &&
    "condition" in value &&
    isSheetCondition(value.condition)
  )
}

export function conditionConfirmed(
  snapshot: Pick<LssLink, "statuses" | "exhaustion">,
  action: LssConditionAction,
) {
  if (action.type === "exhaustion.set") return snapshot.exhaustion === action.value
  return (
    snapshot.statuses !== undefined &&
    snapshot.statuses.some(entry => entry.id === action.condition) ===
      (action.type === "condition.add")
  )
}

const active = (effect: ConditionEffect) =>
  effect.remaining === null || effect.remaining > 0

function reported(link: LssLink | null | undefined, id: ConditionId) {
  return id === "exhaustion"
    ? !!link?.exhaustion
    : !!link?.statuses?.some(s => s.id === id)
}

/** An expired timer is not confirmation from the sheet. Keep a visible,
 * retryable marker if the command fails or the room goes offline. */
export function visibleConditions(profile: TokenProfile) {
  const all = profile.conditions ?? []
  const visible = all.filter(active)
  const link = profile.lss
  if (!link?.sync || link.provider !== "character-api") return visible
  const owner = link.characterId.toLowerCase()
  for (const effect of all) {
    if (
      effect.lssId !== owner ||
      active(effect) ||
      !reported(link, effect.condition) ||
      visible.some(e => e.lssId === owner && e.condition === effect.condition)
    )
      continue
    visible.push({ ...effect, duration: null, remaining: null, awaitingRemoval: true })
  }
  return visible
}

/** Merge only the sheet's own sources at journal replay time. Preserve local
 * effects, expired timers needed for Previous turn, and concurrent edits. */
export function mergeSheetConditions(profile: TokenProfile, previous?: LssLink | null) {
  const link = profile.lss
  if (
    !link?.sync ||
    link.provider !== "character-api" ||
    link.snapshotVersion === undefined
  )
    return
  const owner = link.characterId.toLowerCase()
  const wanted = new Set<ConditionId>(link.statuses?.map(s => s.id))
  if (link.exhaustion) wanted.add("exhaustion")
  const effects = (profile.conditions ?? [])
    .filter(
      effect =>
        effect.lssId !== owner ||
        !active(effect) ||
        !publishesCondition(link, effect.condition) ||
        wanted.has(effect.condition),
    )
    .map(effect =>
      effect.lssId === owner &&
      active(effect) &&
      effect.condition === "exhaustion" &&
      link.exhaustion
        ? { ...effect, level: link.exhaustion }
        : effect,
    )
  for (const id of wanted) {
    // A health update may arrive between expiration and the removal receipt.
    const unchanged =
      previous?.characterId.toLowerCase() === owner && reported(previous, id)
    if (
      effects.some(
        e => e.lssId === owner && e.condition === id && (active(e) || unchanged),
      )
    )
      continue
    if (effects.filter(active).length >= 64) break
    const effect: ConditionEffect = {
      id: `lss:${owner}:${id}:${link.snapshotVersion}`,
      condition: id,
      lssId: owner,
      source: "",
      duration: null,
      remaining: null,
      timing: "round",
      ...(id === "exhaustion" ? { level: link.exhaustion } : {}),
    }
    if (effects.some(e => e.id === effect.id)) continue
    if (id === "exhaustion") effects.unshift(effect)
    else effects.push(effect)
  }
  if (profile.conditions || effects.length) profile.conditions = effects
}
