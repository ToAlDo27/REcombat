import type {
  Actor,
  Combatant,
  CombatEstimate,
  CombatState,
  ConditionEffect,
  ConditionEvent,
  ConditionTarget,
  Operation,
  RollResult,
  Settings,
  TokenProfile,
} from "./types"
import {
  AUTO_UNCONSCIOUS_ID,
  normalizeCondition,
  normalizeConditionPatch,
  withAutoUnconscious,
} from "./conditions"
import { mergeSheetConditions, visibleConditions } from "./lssConditions"
import { isLssParticipant, newLssParticipant, sheetId } from "./lssParticipants"
import {
  normalizeTokenPatch,
  normalizeTokenProfile,
  tokenProfileFromCombatant,
} from "./tokenData"

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  gmMode: true,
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
    estimates: {},
    tokenProfiles: {},
    removedTokenIds: [],
    removedLssIds: [],
    settings: { ...DEFAULT_SETTINGS },
    turn: { active: false, combatantId: null, round: 1, eventId: null },
    opCount: 0,
    conditionEvents: [],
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
      (!settings.gmMode &&
        (settings.playerEdit === "all" ||
          (combatant.assignedOwnerId ?? combatant.ownerId) === actor.id)))
  )
}

export function canControl(actor: Actor | null, settings: Settings): boolean {
  return (
    !!actor && (actor.role === "GM" || (!settings.gmMode && settings.playersCanAdvance))
  )
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function orderedCombatants(
  state: CombatState & { items?: { id: string }[] },
): Combatant[] {
  const present = state.items && new Set(state.items.map(item => item.id))
  const roster = state.combatants.filter(
    c =>
      !present ||
      !c.tokenId ||
      present.has(c.tokenId) ||
      isLssParticipant(c) ||
      !!c.localLssId,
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
    if (value.initiative !== null && value.initiativeSource === "lss")
      result.initiativeSource = "lss"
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
    "gmMode",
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

function conditionTarget(value: unknown): ConditionTarget | null {
  if (!record(value)) return null
  if (text(value.tokenId, 200)) {
    const base = normalizeTokenProfile(value.base)
    return base ? { tokenId: value.tokenId, base } : null
  }
  return text(value.id, 250) ? { id: value.id } : null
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
        ...(value.automatic === true ? { automatic: true } : {}),
        ...(value.initiative ? { initiative: value.initiative } : {}),
        combatant: {
          ...patch,
          id: c.id,
          ...(c.tokenId ? { tokenId: c.tokenId } : {}),
        } as Combatant,
      }
    }
    case "lssState": {
      if (
        !text(value.id, 250) ||
        typeof value.characterId !== "string" ||
        !/^[a-f\d]{24}$/u.test(value.characterId) ||
        (value.mode !== "pause" && value.mode !== "local" && value.mode !== "relink")
      )
        return null
      return {
        ...base,
        kind: "lssState",
        id: value.id,
        characterId: value.characterId,
        mode: value.mode,
      }
    }
    case "lssToken": {
      const profile = value.base === null ? null : normalizeTokenProfile(value.base)
      if (
        !text(value.id, 100) ||
        !/^lss:[a-f\d]{24}$/u.test(value.id) ||
        !text(value.tokenId, 200) ||
        (value.base !== null && !profile) ||
        (value.previousTokenId !== undefined && !text(value.previousTokenId, 200))
      )
        return null
      return {
        ...base,
        kind: "lssToken",
        id: value.id,
        tokenId: value.tokenId,
        base: profile,
        ...(value.previousTokenId ? { previousTokenId: value.previousTokenId } : {}),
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
    case "estimate":
      return text(value.id, 250) &&
        (value.field === "hp" || value.field === "ac") &&
        (value.value === null || integer(value.value, 0, 9_999_999))
        ? {
            ...base,
            kind: "estimate",
            id: value.id,
            field: value.field,
            value: value.value,
          }
        : null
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
    case "conditionAdd": {
      const target = conditionTarget(value.target)
      const effect = normalizeCondition(value.effect)
      return target && effect && effect.id !== AUTO_UNCONSCIOUS_ID
        ? { ...base, kind: "conditionAdd", target, effect }
        : null
    }
    case "conditionRemove": {
      const target = conditionTarget(value.target)
      return target && text(value.effectId, 200) && value.effectId !== AUTO_UNCONSCIOUS_ID
        ? { ...base, kind: "conditionRemove", target, effectId: value.effectId }
        : null
    }
    case "conditionUpdate": {
      const target = conditionTarget(value.target)
      const patch = normalizeConditionPatch(value.patch)
      return target &&
        text(value.effectId, 200) &&
        value.effectId !== AUTO_UNCONSCIOUS_ID &&
        patch &&
        Object.keys(patch).length
        ? { ...base, kind: "conditionUpdate", target, effectId: value.effectId, patch }
        : null
    }
    case "remove":
      return text(value.id, 250) ? { ...base, kind: "remove", id: value.id } : null
    case "removeMany":
      return Array.isArray(value.ids) &&
        value.ids.length &&
        value.ids.every(id => text(id, 250))
        ? { ...base, kind: "removeMany", ids: [...new Set<string>(value.ids)] }
        : null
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
        (value.direction !== undefined &&
          value.direction !== 1 &&
          value.direction !== -1) ||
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
        ...(value.direction === 1 || value.direction === -1
          ? { direction: value.direction }
          : {}),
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
  const expiredAc = profile.temporaryAc && profile.temporaryAc.remaining <= 0
  const expiredConditions = profile.conditions?.some(
    effect => effect.remaining !== null && effect.remaining <= 0,
  )
  return withAutoUnconscious(
    expiredAc || expiredConditions
      ? {
          ...profile,
          ...(expiredAc ? { temporaryAc: null } : {}),
          ...(expiredConditions ? { conditions: visibleConditions(profile) } : {}),
        }
      : profile,
  )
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
  const estimates = new Map<string, CombatEstimate>()
  const removed = new Set<string>()
  const removedSheets = new Set<string>()
  const profiles = new Map<string, CombatState["tokenProfiles"][string]>()
  const beforeBinding = new Map<string, CombatState["tokenProfiles"][string]>()
  const recordCondition = (
    op: Operation,
    profile: TokenProfile,
    effect: ConditionEffect,
    action: ConditionEvent["action"],
    round: number,
    combatantId?: string,
    tokenId?: string,
  ) => {
    const events = state.conditionEvents!
    events.push({
      id: `${op.idempotencyId}/${effect.id}/${action}`,
      round,
      name: profile.name,
      condition: effect.condition,
      source: effect.source,
      action,
      ...(combatantId ? { combatantId } : {}),
      ...(tokenId ? { tokenId } : {}),
    })
    if (events.length > 100) events.shift()
  }
  const receiveConditions = (
    op: Operation,
    profile: TokenProfile,
    previousLink: TokenProfile["lss"],
    combatantId?: string,
    tokenId?: string,
  ) => {
    const previous = profile.conditions ?? []
    mergeSheetConditions(profile, previousLink)
    const next = profile.conditions ?? []
    for (const effect of previous) {
      if (effect.lssId && !next.some(e => e.id === effect.id))
        recordCondition(
          op,
          profile,
          effect,
          "removed",
          state.turn.round,
          combatantId,
          tokenId,
        )
    }
    for (const effect of next) {
      if (!effect.lssId) continue
      const old = previous.find(e => e.id === effect.id)
      if (!old || old.level !== effect.level)
        recordCondition(
          op,
          profile,
          effect,
          old ? "updated" : "added",
          state.turn.round,
          combatantId,
          tokenId,
        )
    }
  }
  const shiftConditions = (
    op: Operation,
    profile: TokenProfile,
    timing: ConditionEffect["timing"],
    amount: number,
    round: number,
    combatantId?: string,
    tokenId?: string,
  ) => {
    if (!profile.conditions || !amount) return
    profile.conditions = profile.conditions.map(effect => {
      if (
        effect.timing !== timing ||
        effect.duration === null ||
        effect.remaining === null
      )
        return effect
      const remaining = Math.min(effect.duration, effect.remaining - amount)
      if (effect.remaining > 0 && remaining <= 0)
        recordCondition(op, profile, effect, "expired", round, combatantId, tokenId)
      else if (effect.remaining <= 0 && remaining > 0)
        recordCondition(op, profile, effect, "restored", round, combatantId, tokenId)
      return { ...effect, remaining }
    })
  }
  const targetProfile = (target: ConditionTarget) => {
    if ("tokenId" in target) {
      const profile = profiles.get(target.tokenId) ?? { ...target.base }
      const combatant = [...roster.values()].find(c => c.tokenId === target.tokenId)
      profiles.set(target.tokenId, profile)
      return { profile, combatant, tokenId: target.tokenId }
    }
    const combatant = roster.get(target.id)
    if (!combatant) return null
    const profile = (combatant.tokenId && profiles.get(combatant.tokenId)) || combatant
    return { profile, combatant, tokenId: combatant.tokenId }
  }
  const shiftCombatant = (
    op: Operation,
    id: string | null,
    timing: ConditionEffect["timing"],
    amount: number,
    round: number,
  ) => {
    const c = id ? roster.get(id) : undefined
    if (!c) return
    const profile = (c.tokenId && profiles.get(c.tokenId)) || c
    shiftConditions(op, profile, timing, amount, round, c.id, c.tokenId)
    if (profile !== c) c.conditions = profile.conditions
  }
  const remember = (combatant: Combatant) => {
    if (combatant.tokenId)
      profiles.set(combatant.tokenId, tokenProfileFromCombatant(combatant))
  }
  for (const op of [...byId.values()].sort(compareOperations)) {
    state.opCount++
    switch (op.kind) {
      case "add": {
        // Registration is idempotent, including two users selecting the same token.
        const sheet = sheetId(op.combatant)
        // A background import from another GM can arrive after a manual removal.
        if (op.automatic && sheet && removedSheets.has(sheet)) break
        if (
          sheet &&
          [...roster.values()].some(
            c =>
              sheetId(c) === sheet &&
              (isLssParticipant(c) || isLssParticipant(op.combatant)),
          )
        )
          break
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
          const registered = sheetId(combatant)
          if (registered) removedSheets.delete(registered)
          remember(combatant)
        }
        break
      }
      case "lssState": {
        const c = roster.get(op.id)
        if (!c) break
        if (op.mode === "relink") {
          if (
            c.lss ||
            c.localLssId !== op.characterId ||
            [...roster.values()].some(other => sheetId(other) === op.characterId)
          )
            break
          c.lss = newLssParticipant(
            { characterId: op.characterId, name: c.name },
            c.ownerId,
          ).lss
          delete c.localLssId
          removedSheets.delete(op.characterId)
        } else {
          if (!c.lss || sheetId(c) !== op.characterId) break
          if (op.mode === "pause") {
            c.lss = { ...c.lss, paused: true }
          } else {
            if (!c.lss.paused) break
            c.localLssId = op.characterId
            c.conditions = c.conditions?.map(effect => {
              const local = { ...effect }
              delete local.lssId
              return local
            })
            if (c.lss.initiativeBonus !== undefined) c.bonus = c.lss.initiativeBonus
            delete c.initiativeSource
            c.lss = null
            removedSheets.add(op.characterId)
            if (c.tokenId) beforeBinding.delete(c.tokenId)
          }
        }
        remember(c)
        break
      }
      case "lssToken": {
        const c = roster.get(op.id)
        if (!c || !isLssParticipant(c) || c.tokenId !== op.previousTokenId) break
        const existing = [...roster.values()].find(row => row.tokenId === op.tokenId)
        const target = profiles.get(op.tokenId) ?? op.base
        if (op.base && target?.lss && sheetId(target) !== sheetId(c)) break
        if (!op.base && op.tokenId !== c.tokenId) break
        if (c.tokenId) {
          const previous = beforeBinding.get(c.tokenId) ?? profiles.get(c.tokenId)
          if (previous)
            profiles.set(c.tokenId, {
              ...previous,
              ...(c.statsHidden !== undefined ? { statsHidden: c.statsHidden } : {}),
              ...(c.assignedOwnerId !== undefined
                ? { assignedOwnerId: c.assignedOwnerId }
                : {}),
              lss: null,
            })
          beforeBinding.delete(c.tokenId)
          removed.add(c.tokenId)
          delete c.tokenId
        }
        if (!op.base || !target) break
        beforeBinding.set(op.tokenId, target)
        // Linking a sheet must not disclose a previously hidden token or character.
        if (target.statsHidden !== undefined)
          c.statsHidden = c.statsHidden || target.statsHidden
        if (target.assignedOwnerId && !c.assignedOwnerId)
          c.assignedOwnerId = target.assignedOwnerId
        if (
          sheetId(target) === sheetId(c) &&
          (target.lss?.snapshotVersion ?? -1) > (c.lss?.snapshotVersion ?? -1)
        ) {
          c.hp = target.hp
          c.maxHp = target.maxHp
          c.tempHp = target.tempHp
          c.ac = target.ac
          c.lss = target.lss
        }
        // Keep the imported row's identity, initiative and effects, including an active turn.
        if (existing && existing !== c) {
          roster.delete(existing.id)
          estimates.delete(existing.id)
          if (state.turn.combatantId === existing.id) state.turn.combatantId = c.id
          c.ownerId = existing.ownerId
        }
        if (c.initiative === null && target.initiative !== null) {
          c.initiative = target.initiative
          if (existing?.lastRoll) c.lastRoll = existing.lastRoll
        }
        if (target.conditions?.length) {
          const effects = new Map((c.conditions ?? []).map(effect => [effect.id, effect]))
          for (const effect of target.conditions) {
            if (
              effect.lssId &&
              !effect.source &&
              effect.duration === null &&
              c.conditions?.some(
                old =>
                  old.lssId === effect.lssId &&
                  old.condition === effect.condition &&
                  (old.remaining === null || old.remaining > 0),
              )
            )
              continue
            if (!effects.has(effect.id)) effects.set(effect.id, effect)
          }
          c.conditions = [...effects.values()].slice(0, 64)
        }
        mergeSheetConditions(c, c.lss)
        if (!c.temporaryAc && target.temporaryAc)
          c.temporaryAc = { ...target.temporaryAc }
        c.tokenId = op.tokenId
        removed.delete(op.tokenId)
        remember(c)
        break
      }
      case "patch": {
        const c = roster.get(op.id)
        if (c) {
          if (
            op.patch.lss?.provider === "character-api" &&
            op.patch.lss.snapshotVersion !== undefined &&
            (sheetId(c) !== sheetId(op.patch) ||
              (c.lss?.snapshotVersion ?? -1) > op.patch.lss.snapshotVersion)
          )
            break
          const previousLink = c.lss
          Object.assign(c, op.patch)
          if (op.patch.lss?.snapshotVersion !== undefined)
            receiveConditions(op, c, previousLink, c.id, c.tokenId)
          c.hp = Math.min(c.hp, c.maxHp)
          if (own(op.patch, "initiative") && !own(op.patch, "lastRoll")) delete c.lastRoll
          if (own(op.patch, "initiative") && !op.patch.initiativeSource)
            delete c.initiativeSource
          remember(c)
        }
        break
      }
      case "estimate": {
        if (!roster.has(op.id)) break
        const current = { ...estimates.get(op.id) }
        if (op.value === null) delete current[op.field]
        else current[op.field] = op.value
        if (Object.keys(current).length) estimates.set(op.id, current)
        else estimates.delete(op.id)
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
      case "conditionAdd": {
        const target = targetProfile(op.target)
        if (!target) break
        const current = target.profile.conditions ?? []
        const active = current.filter(
          effect => effect.remaining === null || effect.remaining > 0,
        )
        if (
          current.some(effect => effect.id === op.effect.id) ||
          (active.length >= 64 &&
            !(
              op.effect.condition === "exhaustion" &&
              active.some(effect => effect.condition === "exhaustion")
            ))
        )
          break
        target.profile.conditions = [
          ...current.filter(
            effect =>
              op.effect.condition !== "exhaustion" || effect.condition !== "exhaustion",
          ),
          { ...op.effect },
        ]
        if (target.combatant && target.profile !== target.combatant)
          target.combatant.conditions = target.profile.conditions
        if (target.tokenId) removed.delete(target.tokenId)
        recordCondition(
          op,
          target.profile,
          op.effect,
          "added",
          state.turn.round,
          target.combatant?.id,
          target.tokenId,
        )
        break
      }
      case "conditionRemove": {
        const target = targetProfile(op.target)
        if (!target) break
        const existing = target.profile.conditions?.find(
          effect => effect.id === op.effectId,
        )
        if (!existing) break
        target.profile.conditions = target.profile.conditions?.filter(
          effect => effect.id !== op.effectId,
        )
        if (target.combatant && target.profile !== target.combatant)
          target.combatant.conditions = target.profile.conditions
        recordCondition(
          op,
          target.profile,
          existing,
          "removed",
          state.turn.round,
          target.combatant?.id,
          target.tokenId,
        )
        break
      }
      case "conditionUpdate": {
        const target = targetProfile(op.target)
        if (!target) break
        const existing = target.profile.conditions?.find(
          effect => effect.id === op.effectId,
        )
        if (
          !existing ||
          (existing.remaining !== null && existing.remaining <= 0) ||
          (op.patch.level !== undefined && existing.condition !== "exhaustion")
        )
          break
        const updated = {
          ...existing,
          ...op.patch,
          ...(op.patch.duration !== undefined ? { remaining: op.patch.duration } : {}),
        }
        target.profile.conditions = target.profile.conditions?.map(effect =>
          effect.id === op.effectId ? updated : effect,
        )
        if (target.combatant && target.profile !== target.combatant)
          target.combatant.conditions = target.profile.conditions
        recordCondition(
          op,
          target.profile,
          updated,
          "updated",
          state.turn.round,
          target.combatant?.id,
          target.tokenId,
        )
        break
      }
      case "roll": {
        const c = roster.get(op.id)
        if (c) {
          c.initiative = op.result.total
          c.lastRoll = { ...op.result }
          delete c.initiativeSource
          remember(c)
        }
        break
      }
      case "token": {
        const previous = profiles.get(op.tokenId) ?? op.base
        const patch = { ...op.patch }
        const incoming = patch.lss
        const existing = previous.lss
        // A delayed snapshot must not reattach a sheet after a detach or reassignment.
        if (
          incoming?.provider === "character-api" &&
          incoming.snapshotVersion !== undefined &&
          sheetId(op.base) === sheetId(patch) &&
          sheetId(previous) !== sheetId(patch)
        )
          break
        if (
          incoming?.provider === "character-api" &&
          existing?.provider === "character-api" &&
          incoming.characterId.toLowerCase() === existing.characterId.toLowerCase() &&
          incoming.snapshotVersion !== undefined &&
          existing.snapshotVersion !== undefined &&
          incoming.snapshotVersion < existing.snapshotVersion
        ) {
          delete patch.lss
          delete patch.hp
          delete patch.maxHp
          delete patch.tempHp
          delete patch.ac
        }
        const profile = { ...previous, ...patch }
        if (patch.lss?.snapshotVersion !== undefined)
          receiveConditions(
            op,
            profile,
            previous.lss,
            [...roster.values()].find(c => c.tokenId === op.tokenId)?.id,
            op.tokenId,
          )
        profile.hp = Math.min(profile.hp, profile.maxHp)
        profiles.set(op.tokenId, profile)
        for (const c of roster.values()) {
          if (c.tokenId !== op.tokenId) continue
          Object.assign(c, profile)
          if (own(op.patch, "initiative")) {
            delete c.lastRoll
            delete c.initiativeSource
          }
        }
        break
      }
      case "remove":
      case "removeMany": {
        // Remove the exact selection the user confirmed, never a later arrival.
        for (const id of op.kind === "remove" ? [op.id] : op.ids) {
          const row = roster.get(id)
          const removedSheet = sheetId(row)
          if (removedSheet) removedSheets.add(removedSheet)
          if (row?.tokenId) removed.add(row.tokenId)
          roster.delete(id)
          estimates.delete(id)
          if (state.turn.combatantId === id) state.turn.combatantId = null
        }
        break
      }
      case "settings":
        Object.assign(state.settings, op.patch)
        break
      case "resetInitiative":
        for (const c of roster.values()) {
          c.initiative = null
          delete c.lastRoll
          delete c.initiativeSource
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
              for (const [tokenId, profile] of profiles) {
                shiftTemporaryAc(profile, elapsed)
                const c = [...roster.values()].find(
                  combatant => combatant.tokenId === tokenId,
                )
                shiftConditions(op, profile, "round", elapsed, op.round, c?.id, tokenId)
              }
              for (const combatant of roster.values()) {
                const profile = combatant.tokenId && profiles.get(combatant.tokenId)
                if (profile) {
                  combatant.temporaryAc = profile.temporaryAc
                  combatant.conditions = profile.conditions
                } else {
                  shiftTemporaryAc(combatant, elapsed)
                  shiftConditions(op, combatant, "round", elapsed, op.round, combatant.id)
                }
              }
            }
            const direction = op.direction ?? (elapsed < 0 ? -1 : 1)
            if (direction === 1) {
              shiftCombatant(op, state.turn.combatantId, "end", 1, op.round)
              shiftCombatant(op, op.combatantId, "start", 1, op.round)
            } else {
              shiftCombatant(op, state.turn.combatantId, "start", -1, op.round)
              shiftCombatant(op, op.combatantId, "end", -1, op.round)
            }
          } else if (state.turn.active && !op.active) {
            // Expired effects must not reappear when a later combat starts at round 1.
            for (const profile of profiles.values())
              if (profile.temporaryAc && profile.temporaryAc.remaining <= 0)
                profile.temporaryAc = null
            for (const combatant of roster.values())
              if (combatant.temporaryAc && combatant.temporaryAc.remaining <= 0)
                combatant.temporaryAc = null
            for (const profile of [...profiles.values(), ...roster.values()]) {
              if (!profile.conditions) continue
              profile.conditions = profile.conditions.filter(
                effect => effect.remaining === null || effect.remaining > 0,
              )
              mergeSheetConditions(profile)
            }
          } else if (!state.turn.active && op.active) {
            shiftCombatant(op, op.combatantId, "start", 1, op.round)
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
  // Historical shared-register settings must not bring back the removed layout.
  state.settings.gmMode = true
  state.estimates = Object.fromEntries(estimates)
  state.combatants = [...roster.values()].map(visibleTemporaryAc)
  state.removedTokenIds = [...removed]
  state.removedLssIds = [...removedSheets]
  state.tokenProfiles = Object.fromEntries(
    [...profiles].map(([id, profile]) => [id, visibleTemporaryAc(profile)]),
  )
  if (!state.combatants.length) {
    state.turn.active = false
    state.turn.combatantId = null
  }
  return state
}
