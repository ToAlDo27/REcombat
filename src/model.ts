import type {
  Actor,
  Combatant,
  CombatState,
  Operation,
  RollResult,
  Settings,
  TokenProfile,
} from "./types"
import {
  normalizeTokenPatch,
  normalizeTokenProfile,
  tokenProfileFromCombatant,
} from "./tokenData"

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  diceSides: 20,
  reverse: false,
  showHp: true,
  showAc: true,
  highlight: true,
  sound: true,
  playerEdit: "all",
  playersCanAdvance: false,
  hideNpcStats: false,
  rollMode: "normal",
  tokenInitiative: "manual",
})

export function emptyState(): CombatState {
  return {
    combatants: [],
    tokenProfiles: {},
    removedTokenIds: [],
    settings: { ...DEFAULT_SETTINGS },
    turn: { active: false, combatantId: null, round: 1, eventId: null },
    opCount: 0,
  }
}

export function canEdit(
  combatant: Combatant,
  actor: Actor | null,
  settings: Settings,
): boolean {
  return (
    !!actor &&
    (actor.role === "GM" ||
      settings.playerEdit === "all" ||
      combatant.ownerId === actor.id)
  )
}

export function canControl(actor: Actor | null, settings: Settings): boolean {
  return !!actor && (actor.role === "GM" || settings.playersCanAdvance)
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function orderedCombatants(
  state: CombatState & { items?: { id: string }[] },
): Combatant[] {
  const present = state.items && new Set(state.items.map(item => item.id))
  const roster = state.combatants.filter(
    c => !present || !c.tokenId || present.has(c.tokenId),
  )
  return roster.sort((a, b) => {
    // Unrolled participants stay at the end in either initiative direction.
    if (a.initiative === null && b.initiative !== null) return 1
    if (b.initiative === null && a.initiative !== null) return -1
    const initiative = (a.initiative ?? 0) - (b.initiative ?? 0)
    return (
      (state.settings.reverse ? initiative : -initiative) ||
      b.bonus - a.bonus ||
      compareText(a.name, b.name) ||
      compareText(a.id, b.id)
    )
  })
}

const own = (object: object, key: PropertyKey) =>
  Object.prototype.hasOwnProperty.call(object, key)
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown, max = 200): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max
const number = (value: unknown, min = -1_000_000, max = 1_000_000): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
const integer = (value: unknown, min: number, max: number): value is number =>
  number(value, min, max) && Number.isInteger(value)
const mode = (value: unknown): value is RollResult["mode"] =>
  value === "normal" || value === "advantage" || value === "disadvantage"

function roll(value: unknown): RollResult | null {
  if (
    !record(value) ||
    !integer(value.sides, 2, 1000) ||
    !integer(value.natural, 1, value.sides) ||
    !number(value.total) ||
    !mode(value.mode)
  )
    return null
  return {
    sides: value.sides,
    natural: value.natural,
    total: value.total,
    mode: value.mode,
  }
}

function combatantPatch(
  value: unknown,
): Partial<Omit<Combatant, "id" | "tokenId">> | null {
  if (!record(value)) return null
  const tokenPatch = normalizeTokenPatch(value)
  if (!tokenPatch) return null
  const result: Partial<Omit<Combatant, "id" | "tokenId">> = { ...tokenPatch }
  if (own(value, "name")) {
    if (!text(value.name)) return null
    result.name = value.name
  }
  if (own(value, "ownerId")) {
    if (!text(value.ownerId, 250)) return null
    result.ownerId = value.ownerId
  }
  if (own(value, "initiative")) {
    if (value.initiative !== null && !number(value.initiative)) return null
    result.initiative = value.initiative
  }
  if (own(value, "bonus")) {
    if (!number(value.bonus, -10000, 10000)) return null
    result.bonus = value.bonus
  }
  if (own(value, "hp")) {
    if (!number(value.hp, 0)) return null
    result.hp = value.hp
  }
  if (own(value, "maxHp")) {
    if (!number(value.maxHp, 1)) return null
    result.maxHp = value.maxHp
  }
  if (own(value, "ac")) {
    if (!number(value.ac, 0, 10000)) return null
    result.ac = value.ac
  }
  if (own(value, "faction")) {
    if (value.faction !== "pc" && value.faction !== "npc") return null
    result.faction = value.faction
  }
  if (own(value, "lastRoll")) {
    const resultRoll = roll(value.lastRoll)
    if (!resultRoll) return null
    result.lastRoll = resultRoll
  }
  return result
}

function settingsPatch(value: unknown): Partial<Settings> | null {
  if (!record(value)) return null
  const result: Partial<Settings> = {}
  if (own(value, "diceSides")) {
    if (!integer(value.diceSides, 2, 1000)) return null
    result.diceSides = value.diceSides
  }
  if (own(value, "playerEdit")) {
    if (value.playerEdit !== "all" && value.playerEdit !== "own") return null
    result.playerEdit = value.playerEdit
  }
  if (own(value, "rollMode")) {
    if (!mode(value.rollMode)) return null
    result.rollMode = value.rollMode
  }
  if (own(value, "tokenInitiative")) {
    if (
      value.tokenInitiative !== "manual" &&
      value.tokenInitiative !== "roll" &&
      value.tokenInitiative !== "empty"
    )
      return null
    result.tokenInitiative = value.tokenInitiative
  }
  for (const key of [
    "reverse",
    "showHp",
    "showAc",
    "highlight",
    "sound",
    "playersCanAdvance",
    "hideNpcStats",
  ] as const) {
    if (own(value, key)) {
      const field = value[key]
      if (typeof field !== "boolean") return null
      result[key] = field
    }
  }
  return result
}

/** Keep the journal safe to replay: validate and copy only known, bounded fields. */
export function normalizeOperation(value: unknown): Operation | null {
  if (
    !record(value) ||
    value.schema !== 1 ||
    !text(value.idempotencyId, 250) ||
    !text(value.actorId, 250) ||
    !integer(value.clock, 1, Number.MAX_SAFE_INTEGER - 1)
  )
    return null
  const base = {
    schema: 1 as const,
    idempotencyId: value.idempotencyId,
    actorId: value.actorId,
    clock: value.clock,
  }
  switch (value.kind) {
    case "add": {
      if (!record(value.combatant) || !text(value.combatant.id, 250)) return null
      const c = value.combatant
      const patch = combatantPatch(c)
      if (
        !patch ||
        !text(patch.name) ||
        !text(patch.ownerId, 250) ||
        !(patch.initiative === null || number(patch.initiative)) ||
        !number(patch.bonus) ||
        !number(patch.hp, 0) ||
        !number(patch.maxHp, 1) ||
        !number(patch.ac, 0) ||
        !patch.faction
      )
        return null
      if (c.tokenId !== undefined && !text(c.tokenId, 200)) return null
      if (
        value.initiative !== undefined &&
        value.initiative !== "manual" &&
        value.initiative !== "roll" &&
        value.initiative !== "empty"
      )
        return null
      return {
        ...base,
        kind: "add",
        ...(value.initiative ? { initiative: value.initiative } : {}),
        combatant: {
          ...patch,
          id: c.id,
          ...(c.tokenId ? { tokenId: c.tokenId } : {}),
        } as Combatant,
      }
    }
    case "token": {
      const baseProfile = normalizeTokenProfile(value.base)
      const patch = normalizeTokenPatch(value.patch)
      return text(value.tokenId, 200) && baseProfile && patch
        ? { ...base, kind: "token", tokenId: value.tokenId, base: baseProfile, patch }
        : null
    }
    case "patch": {
      const patch = combatantPatch(value.patch)
      return text(value.id, 250) && patch
        ? { ...base, kind: "patch", id: value.id, patch }
        : null
    }
    case "damage":
      return Array.isArray(value.ids) &&
        value.ids.length &&
        value.ids.every(id => text(id, 250)) &&
        integer(value.amount, 1, 2_000_000)
        ? {
            ...base,
            kind: "damage",
            ids: [...new Set<string>(value.ids)],
            amount: value.amount,
          }
        : null
    case "hp":
      return text(value.id, 250) && number(value.delta, -2_000_000, 1_000_000)
        ? { ...base, kind: "hp", id: value.id, delta: value.delta }
        : null
    case "temporaryAcValue":
      return text(value.id, 250) && integer(value.value, 0, 40)
        ? { ...base, kind: "temporaryAcValue", id: value.id, value: value.value }
        : null
    case "remove":
      return text(value.id, 250) ? { ...base, kind: "remove", id: value.id } : null
    case "roll": {
      const result = roll(value.result)
      return text(value.id, 250) && result
        ? { ...base, kind: "roll", id: value.id, result }
        : null
    }
    case "settings": {
      const patch = settingsPatch(value.patch)
      return patch ? { ...base, kind: "settings", patch } : null
    }
    case "resetInitiative":
      return { ...base, kind: "resetInitiative" }
    case "turn":
      if (
        (value.combatantId !== null && !text(value.combatantId, 250)) ||
        (value.expectedEventId !== null && !text(value.expectedEventId, 250)) ||
        !integer(value.round, 1, 1_000_000) ||
        typeof value.active !== "boolean"
      )
        return null
      return {
        ...base,
        kind: "turn",
        combatantId: value.combatantId,
        round: value.round,
        active: value.active,
        expectedEventId: value.expectedEventId,
      }
    default:
      return null
  }
}

export function compareOperations(a: Operation, b: Operation): number {
  return (
    a.clock - b.clock ||
    compareText(a.actorId, b.actorId) ||
    compareText(a.idempotencyId, b.idempotencyId)
  )
}

function changeHealth(c: Combatant, delta: number) {
  const absorbed = Math.min(c.tempHp ?? 0, Math.max(0, -delta))
  if (absorbed) c.tempHp = (c.tempHp ?? 0) - absorbed
  c.hp = Math.max(0, Math.min(c.maxHp, c.hp + delta + absorbed))
}

/** Count only accepted round changes; keeping an expired effect during replay
 * lets Previous/Next restore it without consuming the same round twice. */
function shiftTemporaryAc(profile: TokenProfile, rounds: number) {
  const effect = profile.temporaryAc
  if (effect)
    profile.temporaryAc = {
      ...effect,
      remaining: Math.min(effect.duration, effect.remaining - rounds),
    }
}
function visibleTemporaryAc<T extends TokenProfile>(profile: T): T {
  return profile.temporaryAc && profile.temporaryAc.remaining <= 0
    ? { ...profile, temporaryAc: null }
    : profile
}

/** A unique metadata key per operation avoids read/modify/write roster races. */
export function reduceOperations(values: Iterable<unknown>): CombatState {
  const byId = new Map<string, Operation>()
  for (const value of values) {
    const op = normalizeOperation(value)
    if (op && !byId.has(op.idempotencyId)) byId.set(op.idempotencyId, op)
  }
  const state = emptyState()
  const roster = new Map<string, Combatant>()
  const removed = new Set<string>()
  const profiles = new Map<string, CombatState["tokenProfiles"][string]>()
  const remember = (combatant: Combatant) => {
    if (combatant.tokenId)
      profiles.set(combatant.tokenId, tokenProfileFromCombatant(combatant))
  }
  for (const op of [...byId.values()].sort(compareOperations)) {
    state.opCount++
    switch (op.kind) {
      case "add": {
        // Registration is idempotent, including two users selecting the same token.
        if (
          !roster.has(op.combatant.id) &&
          !(
            op.combatant.tokenId &&
            [...roster.values()].some(c => c.tokenId === op.combatant.tokenId)
          )
        ) {
          const profile = op.combatant.tokenId
            ? profiles.get(op.combatant.tokenId)
            : undefined
          const combatant: Combatant = {
            ...op.combatant,
            ...profile,
            ...(op.initiative === "roll"
              ? { initiative: op.combatant.initiative, lastRoll: op.combatant.lastRoll }
              : {}),
            ...(op.initiative === "empty" ? { initiative: null } : {}),
          }
          combatant.hp = Math.min(combatant.hp, combatant.maxHp)
          roster.set(combatant.id, combatant)
          if (combatant.tokenId) removed.delete(combatant.tokenId)
          remember(combatant)
        }
        break
      }
      case "patch": {
        const c = roster.get(op.id)
        if (c) {
          Object.assign(c, op.patch)
          c.hp = Math.min(c.hp, c.maxHp)
          if (own(op.patch, "initiative") && !own(op.patch, "lastRoll")) delete c.lastRoll
          remember(c)
        }
        break
      }
      case "damage": {
        for (const id of op.ids) {
          const c = roster.get(id)
          if (c) {
            changeHealth(c, -op.amount)
            remember(c)
          }
        }
        break
      }
      case "hp": {
        const c = roster.get(op.id)
        if (c) {
          changeHealth(c, op.delta)
          remember(c)
        }
        break
      }
      case "temporaryAcValue": {
        const c = roster.get(op.id)
        if (c?.temporaryAc && c.temporaryAc.remaining > 0) {
          c.temporaryAc = { ...c.temporaryAc, value: op.value }
          remember(c)
        }
        break
      }
      case "roll": {
        const c = roster.get(op.id)
        if (c) {
          c.initiative = op.result.total
          c.lastRoll = { ...op.result }
          remember(c)
        }
        break
      }
      case "token": {
        const profile = { ...(profiles.get(op.tokenId) ?? op.base), ...op.patch }
        profile.hp = Math.min(profile.hp, profile.maxHp)
        profiles.set(op.tokenId, profile)
        for (const c of roster.values()) {
          if (c.tokenId !== op.tokenId) continue
          Object.assign(c, profile)
          if (own(op.patch, "initiative")) delete c.lastRoll
        }
        break
      }
      case "remove": {
        const tokenId = roster.get(op.id)?.tokenId
        if (tokenId) removed.add(tokenId)
        roster.delete(op.id)
        if (state.turn.combatantId === op.id) state.turn.combatantId = null
        break
      }
      case "settings":
        Object.assign(state.settings, op.patch)
        break
      case "resetInitiative":
        for (const c of roster.values()) {
          c.initiative = null
          delete c.lastRoll
          remember(c)
        }
        break
      case "turn":
        // Two Next clicks based on the same turn become a single transition.
        if (
          state.turn.eventId === op.expectedEventId &&
          (!op.active || (!!op.combatantId && roster.has(op.combatantId)))
        ) {
          if (state.turn.active && op.active) {
            const elapsed = op.round - state.turn.round
            if (elapsed) {
              for (const profile of profiles.values()) shiftTemporaryAc(profile, elapsed)
              for (const combatant of roster.values()) {
                const profile = combatant.tokenId && profiles.get(combatant.tokenId)
                if (profile) combatant.temporaryAc = profile.temporaryAc
                else shiftTemporaryAc(combatant, elapsed)
              }
            }
          } else if (state.turn.active && !op.active) {
            // Expired effects must not reappear when a later combat starts at round 1.
            for (const profile of profiles.values())
              if (profile.temporaryAc && profile.temporaryAc.remaining <= 0)
                profile.temporaryAc = null
            for (const combatant of roster.values())
              if (combatant.temporaryAc && combatant.temporaryAc.remaining <= 0)
                combatant.temporaryAc = null
          }
          state.turn = {
            active: op.active,
            combatantId: op.active ? op.combatantId : null,
            round: op.round,
            eventId: op.idempotencyId,
          }
        }
        break
    }
  }
  state.combatants = [...roster.values()].map(visibleTemporaryAc)
  state.removedTokenIds = [...removed]
  state.tokenProfiles = Object.fromEntries(
    [...profiles].map(([id, profile]) => [id, visibleTemporaryAc(profile)]),
  )
  if (!state.combatants.length) {
    state.turn.active = false
    state.turn.combatantId = null
  }
  return state
}
