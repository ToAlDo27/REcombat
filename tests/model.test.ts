import { describe, expect, it } from "vitest"
import {
  canControl,
  canEdit,
  emptyState,
  normalizeOperation,
  orderedCombatants,
  reduceOperations,
} from "../src/model"
import type { Actor, Combatant, Command, Operation } from "../src/types"
import { newLssParticipant } from "../src/lssParticipants"
import { tokenProfileFromCombatant } from "../src/tokenData"

const fighter = (id = "a"): Combatant => ({
  id,
  name: id,
  ownerId: "alice",
  initiative: null,
  bonus: 0,
  hp: 20,
  maxHp: 20,
  ac: 12,
  faction: "pc",
})
const op = (
  command: Command,
  clock: number,
  actorId = "alice",
  idempotencyId = `${actorId}-${clock}`,
): Operation => ({ ...command, schema: 1, clock, actorId, idempotencyId })

describe("persistent combat operation reducer", () => {
  it("preserves the GM's hidden token when an LSS participant replaces the local row", () => {
    const hero = newLssParticipant(
      { characterId: "65400000000000000000ab01", name: "Лис" },
      "gm",
    )
    const local = { ...fighter("token:t"), tokenId: "t", statsHidden: true }
    const entries = [
      op({ kind: "add", combatant: local }, 1, "gm"),
      op({ kind: "add", combatant: hero }, 2, "gm"),
      op(
        {
          kind: "lssToken",
          id: hero.id,
          tokenId: "t",
          base: tokenProfileFromCombatant(local),
        },
        3,
        "gm",
      ),
      op({ kind: "patch", id: hero.id, patch: { hp: 9, maxHp: 12, ac: 17 } }, 4, "gm"),
    ]
    const state = reduceOperations(entries)
    expect(state.combatants).toHaveLength(1)
    expect(state.combatants[0]).toMatchObject({
      id: hero.id,
      tokenId: "t",
      statsHidden: true,
      hp: 9,
      ac: 17,
    })
    expect(state.tokenProfiles.t.statsHidden).toBe(true)
    const after = reduceOperations([
      ...entries,
      op({ kind: "patch", id: hero.id, patch: { statsHidden: false } }, 5, "gm"),
      op(
        { kind: "lssToken", id: hero.id, tokenId: "t", previousTokenId: "t", base: null },
        6,
        "gm",
      ),
    ])
    expect(after.tokenProfiles.t.statsHidden).toBe(false)
  })
  it("keeps a removed sheet out when a delayed automatic import is replayed, until manual restoration", () => {
    const characterId = "65400000000000000000ab01"
    const hero = newLssParticipant({ characterId, name: "Лис" }, "gm")
    const entries = [
      op({ kind: "add", combatant: hero }, 1),
      op({ kind: "remove", id: hero.id }, 2),
      op({ kind: "add", combatant: hero, automatic: true }, 3, "second-gm"),
    ]
    const removed = reduceOperations([...entries].reverse())
    expect(removed.combatants).toHaveLength(0)
    expect(removed.removedLssIds).toEqual([characterId])
    const restored = reduceOperations([
      ...entries,
      op({ kind: "add", combatant: hero }, 4),
    ])
    expect(restored.combatants).toHaveLength(1)
    expect(restored.removedLssIds).toEqual([])
  })

  it("preserves local token effects and rejects delayed updates or changes for another sheet", () => {
    const characterId = "65400000000000000000ab01"
    const other = "65400000000000000000ab02"
    const hero = {
      ...newLssParticipant({ characterId, name: "Лис" }, "gm"),
      tokenId: "t",
      hp: 12,
      maxHp: 20,
      ac: 16,
      initiative: 18,
      temporaryAc: { value: 22, duration: 3, remaining: 2 },
    }
    const state = (mode: "pause" | "local" | "relink", id = characterId): Command => ({
      kind: "lssState",
      id: hero.id,
      characterId: id,
      mode,
    })
    const entries = [
      op({ kind: "add", combatant: hero }, 1),
      op(state("pause", other), 2),
      op(state("local"), 3),
    ]
    expect(reduceOperations(entries).combatants[0]).toEqual(hero)
    const local = reduceOperations([
      ...entries,
      op(state("pause"), 4),
      op(state("local"), 5),
      op({ kind: "hp", id: hero.id, delta: -3 }, 6),
      op(
        {
          kind: "token",
          tokenId: "t",
          base: tokenProfileFromCombatant(hero),
          patch: { hp: 3, lss: { ...hero.lss!, snapshotVersion: 101 } },
        },
        7,
      ),
      op(state("relink", other), 8),
    ])
    expect(local.combatants[0]).toMatchObject({
      ...hero,
      hp: 9,
      lss: null,
      localLssId: characterId,
    })
    expect(local.tokenProfiles.t).toMatchObject({
      lss: null,
      hp: 9,
      initiative: 18,
      temporaryAc: hero.temporaryAc,
    })
    expect(local.removedTokenIds).toEqual([])
    expect(local.removedLssIds).toEqual([characterId])
  })

  it("merges a registered token without resetting the turn, initiative or temporary shield", () => {
    const hero = newLssParticipant(
      { characterId: "65400000000000000000ab01", name: "Лис" },
      "gm",
    )
    const old = {
      ...fighter("token:t"),
      tokenId: "t",
      initiative: 5,
      temporaryAc: { value: 21, duration: 2, remaining: 2 },
    }
    const entries: Operation[] = [
      op({ kind: "add", combatant: old }, 1),
      op(
        {
          kind: "turn",
          active: true,
          round: 1,
          combatantId: old.id,
          expectedEventId: null,
        },
        2,
      ),
      op({ kind: "add", combatant: hero }, 3),
      op({ kind: "patch", id: hero.id, patch: { initiative: 17 } }, 4),
      op(
        {
          kind: "lssToken",
          id: hero.id,
          tokenId: "t",
          base: tokenProfileFromCombatant(old),
        },
        5,
      ),
      op({ kind: "add", combatant: hero }, 6, "second-gm"),
      op(
        {
          kind: "lssToken",
          id: hero.id,
          tokenId: "other",
          base: tokenProfileFromCombatant(old),
        },
        7,
        "second-gm",
      ),
    ]
    const state = reduceOperations([...entries].reverse())
    expect(state.turn).toMatchObject({ active: true, round: 1, combatantId: hero.id })
    expect(state.combatants).toHaveLength(1)
    expect(state.combatants[0]).toMatchObject({
      tokenId: "t",
      id: hero.id,
      name: "Лис",
      ownerId: "alice",
      initiative: 17,
      temporaryAc: old.temporaryAc,
    })
    expect(state.tokenProfiles.t).toMatchObject({ initiative: 17, lss: hero.lss })
    expect(state.tokenProfiles.other).toBeUndefined()
    expect(orderedCombatants({ ...state, items: [] })).toHaveLength(1)
  })

  it("does not copy another sheet's stats after a detach, late snapshot and reassignment", () => {
    const a = newLssParticipant(
      { characterId: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "А" },
      "gm",
    )
    const b = newLssParticipant(
      { characterId: "bbbbbbbbbbbbbbbbbbbbbbbb", name: "Б" },
      "gm",
    )
    const base = tokenProfileFromCombatant(fighter())
    const entries: Operation[] = [
      op({ kind: "add", combatant: { ...a, initiative: 22 } }, 1),
      op({ kind: "add", combatant: b }, 2),
      op({ kind: "lssToken", id: a.id, tokenId: "t", base }, 3),
      op({ kind: "lssToken", id: b.id, tokenId: "t", base }, 4),
      op(
        { kind: "lssToken", id: a.id, tokenId: "t", previousTokenId: "t", base: null },
        5,
      ),
      op(
        {
          kind: "token",
          tokenId: "t",
          base: tokenProfileFromCombatant(a),
          patch: { hp: 15, lss: { ...a.lss!, snapshotVersion: 101 } },
        },
        6,
      ),
    ]
    const detached = reduceOperations(entries)
    expect(detached.removedTokenIds).toContain("t")
    expect(detached.tokenProfiles.t).toMatchObject({
      name: base.name,
      hp: base.hp,
      lss: null,
    })
    expect(detached.combatants.every(row => !row.tokenId)).toBe(true)
    const next = reduceOperations([
      ...entries,
      op({ kind: "lssToken", id: b.id, tokenId: "t", base }, 7),
    ])
    expect(next.tokenProfiles.t).toMatchObject({
      name: "Б",
      initiative: null,
      lss: b.lss,
    })
    expect(next.removedTokenIds).not.toContain("t")
    expect(next.combatants.find(row => row.id === a.id)?.initiative).toBe(22)
  })

  it("keeps the newest LSS snapshot even when another GM writes an older one later", () => {
    const characterId = "65400000000000000000ab01"
    const link = {
      characterId,
      url: `https://longstoryshort.app/characters/digital/${characterId}/`,
      sync: true,
      provider: "character-api" as const,
    }
    const combatant = { ...fighter(), tokenId: "token-a", lss: link }
    const base = {
      name: "a",
      initiative: null,
      bonus: 0,
      hp: 20,
      maxHp: 20,
      ac: 12,
      faction: "pc" as const,
      lss: link,
    }
    const current = { ...link, snapshotVersion: 2000 }
    const old = { ...link, snapshotVersion: 1000 }
    const values: Operation[] = [
      op({ kind: "add", combatant }, 1),
      op(
        {
          kind: "token",
          tokenId: "token-a",
          base,
          patch: { hp: 8, maxHp: 20, ac: 18, lss: current },
        },
        2,
        "gm-a",
      ),
      op(
        {
          kind: "token",
          tokenId: "token-a",
          base,
          patch: { hp: 17, maxHp: 20, ac: 12, lss: old },
        },
        3,
        "gm-b",
      ),
    ]
    const state = reduceOperations(values)
    expect(state.combatants[0]).toMatchObject({
      hp: 8,
      ac: 18,
      lss: { snapshotVersion: 2000 },
    })
    expect(state.tokenProfiles["token-a"]).toMatchObject({ hp: 8, ac: 18 })
  })
  it("counts temporary AC once per accepted round, restores on Previous, and preserves base AC", () => {
    const effect = { value: 21, duration: 2, remaining: 2 }
    const values: Operation[] = [
      op({ kind: "add", combatant: { ...fighter(), tokenId: "token-a" } }, 1),
      op({ kind: "patch", id: "a", patch: { temporaryAc: effect } }, 2),
      op(
        { kind: "turn", active: true, round: 1, combatantId: "a", expectedEventId: null },
        3,
        "alice",
        "start",
      ),
      op({ kind: "patch", id: "a", patch: { ac: 14 } }, 4),
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "start",
        },
        5,
        "alice",
        "round2",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "start",
        },
        5,
        "bob",
        "duplicate",
      ),
    ]
    let state = reduceOperations([...values].reverse())
    expect(state.combatants[0]).toMatchObject({
      ac: 14,
      temporaryAc: { value: 21, remaining: 1 },
    })
    expect(state.tokenProfiles["token-a"].temporaryAc?.remaining).toBe(1)
    values.push(
      op(
        {
          kind: "turn",
          active: true,
          round: 1,
          combatantId: "a",
          expectedEventId: "round2",
        },
        6,
        "alice",
        "back",
      ),
    )
    expect(reduceOperations(values).combatants[0].temporaryAc?.remaining).toBe(2)
    values.push(
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "back",
        },
        7,
        "alice",
        "again",
      ),
    )
    values.push(
      op(
        {
          kind: "turn",
          active: true,
          round: 3,
          combatantId: "a",
          expectedEventId: "again",
        },
        8,
        "alice",
        "expired",
      ),
    )
    state = reduceOperations(values)
    expect(state.combatants[0]).toMatchObject({ ac: 14, temporaryAc: null })
    expect(state.tokenProfiles["token-a"].temporaryAc).toBeNull()
    values.push(
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "expired",
        },
        9,
        "alice",
        "unexpire",
      ),
    )
    expect(reduceOperations(values).combatants[0].temporaryAc).toEqual({
      ...effect,
      remaining: 1,
    })
    values.push(op({ kind: "patch", id: "a", patch: { temporaryAc: null } }, 10))
    values.push(
      op(
        {
          kind: "turn",
          active: true,
          round: 1,
          combatantId: "a",
          expectedEventId: "unexpire",
        },
        11,
        "alice",
        "cleared",
      ),
    )
    expect(reduceOperations(values).combatants[0].temporaryAc).toBeNull()
  })

  it("pauses active effects between battles and never revives expired ones in a new battle", () => {
    const values: Operation[] = [
      op({ kind: "add", combatant: fighter() }, 1),
      op(
        {
          kind: "patch",
          id: "a",
          patch: { temporaryAc: { value: 0, duration: 1, remaining: 1 } },
        },
        2,
      ),
      op(
        { kind: "turn", active: true, round: 1, combatantId: "a", expectedEventId: null },
        3,
        "alice",
        "start",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "start",
        },
        4,
        "alice",
        "next",
      ),
      op(
        {
          kind: "turn",
          active: false,
          round: 2,
          combatantId: null,
          expectedEventId: "next",
        },
        5,
        "alice",
        "end",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 1,
          combatantId: "a",
          expectedEventId: "end",
        },
        6,
        "alice",
        "restart",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "restart",
        },
        7,
        "alice",
        "restart-next",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 1,
          combatantId: "a",
          expectedEventId: "restart-next",
        },
        8,
        "alice",
        "restart-back",
      ),
    ]
    expect(reduceOperations(values).combatants[0]).toMatchObject({
      ac: 12,
      temporaryAc: null,
    })
    const paused = values.slice(0, 3).concat(
      op(
        {
          kind: "turn",
          active: false,
          round: 1,
          combatantId: null,
          expectedEventId: "start",
        },
        4,
        "alice",
        "pause",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 1,
          combatantId: "a",
          expectedEventId: "pause",
        },
        5,
        "alice",
        "resume",
      ),
    )
    expect(reduceOperations(paused).combatants[0].temporaryAc?.remaining).toBe(1)
  })

  it("counts rounds for a token profile even before it is added to the register", () => {
    const base = {
      name: "Token",
      hp: 10,
      maxHp: 10,
      ac: 15,
      bonus: 0,
      initiative: null,
      faction: "pc" as const,
    }
    const effect = { value: 19, duration: 1, remaining: 1 }
    const values: Operation[] = [
      op({ kind: "add", combatant: fighter() }, 1),
      op({ kind: "token", tokenId: "unlisted", base, patch: { temporaryAc: effect } }, 2),
      op(
        { kind: "turn", active: true, round: 1, combatantId: "a", expectedEventId: null },
        3,
        "alice",
        "start",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "start",
        },
        4,
        "alice",
        "next",
      ),
    ]
    expect(reduceOperations(values).tokenProfiles.unlisted).toMatchObject({
      ac: 15,
      temporaryAc: null,
    })
  })

  it("preserves the elapsed duration when an AC edit arrives alongside a round change", () => {
    const values: Operation[] = [
      op({ kind: "add", combatant: { ...fighter(), tokenId: "token-a" } }, 1),
      op(
        {
          kind: "patch",
          id: "a",
          patch: { temporaryAc: { value: 18, duration: 2, remaining: 2 } },
        },
        2,
      ),
      op(
        { kind: "turn", active: true, round: 1, combatantId: "a", expectedEventId: null },
        3,
        "alice",
        "start",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "start",
        },
        4,
        "alice",
        "next",
      ),
      op({ kind: "temporaryAcValue", id: "a", value: 22 }, 4, "bob", "edit"),
    ]
    const state = reduceOperations([...values].reverse())
    expect(state.combatants[0].temporaryAc).toEqual({
      value: 22,
      duration: 2,
      remaining: 1,
    })
    expect(state.tokenProfiles["token-a"].temporaryAc).toEqual({
      value: 22,
      duration: 2,
      remaining: 1,
    })
    expect(normalizeOperation({ ...values[4], value: 41 })).toBeNull()
  })
  it("replays out-of-order delivery and duplicate registrations without resetting stats", () => {
    const add = op({ kind: "add", combatant: { ...fighter(), tokenId: "token-a" } }, 1)
    const patch = op({ kind: "patch", id: "a", patch: { ac: 19, bonus: 4 } }, 2)
    const damage = op({ kind: "hp", id: "a", delta: -7 }, 3)
    const duplicate = op(
      { kind: "add", combatant: { ...fighter("other-id"), tokenId: "token-a" } },
      4,
      "bob",
    )
    const state = reduceOperations([damage, duplicate, add, patch, add, damage])
    expect(state.opCount).toBe(4)
    expect(state.combatants).toEqual([
      { ...fighter(), tokenId: "token-a", ac: 19, bonus: 4, hp: 13 },
    ])
    expect(reduceOperations([add, patch, damage, duplicate])).toEqual(state)
  })

  it("preserves independent fields, additive HP changes, and deterministic same-field resolution", () => {
    const values = [
      op({ kind: "add", combatant: fighter() }, 1),
      op({ kind: "patch", id: "a", patch: { ac: 15, name: "Alice" } }, 2, "alice"),
      op({ kind: "patch", id: "a", patch: { bonus: 8, name: "Bob" } }, 2, "bob"),
      op({ kind: "hp", id: "a", delta: -3 }, 3, "alice"),
      op({ kind: "hp", id: "a", delta: -4 }, 3, "bob"),
    ]
    const forward = reduceOperations(values)
    expect(reduceOperations([...values].reverse())).toEqual(forward)
    expect(forward.combatants[0]).toMatchObject({ ac: 15, bonus: 8, name: "Bob", hp: 13 })
  })

  it("collapses concurrent turn advances from one parent and accepts a later next", () => {
    const values = [
      op({ kind: "add", combatant: fighter("a") }, 1),
      op({ kind: "add", combatant: fighter("b") }, 2),
      op(
        { kind: "turn", active: true, round: 1, combatantId: "a", expectedEventId: null },
        3,
        "alice",
        "start",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 1,
          combatantId: "b",
          expectedEventId: "start",
        },
        4,
        "alice",
        "next-a",
      ),
      op(
        {
          kind: "turn",
          active: true,
          round: 1,
          combatantId: "b",
          expectedEventId: "start",
        },
        4,
        "bob",
        "next-b",
      ),
    ]
    expect(reduceOperations(values).turn).toEqual({
      active: true,
      round: 1,
      combatantId: "b",
      eventId: "next-a",
    })
    values.push(
      op(
        {
          kind: "turn",
          active: true,
          round: 2,
          combatantId: "a",
          expectedEventId: "next-a",
        },
        5,
        "bob",
        "later",
      ),
    )
    expect(reduceOperations([...values].reverse()).turn).toEqual({
      active: true,
      round: 2,
      combatantId: "a",
      eventId: "later",
    })
  })

  it("ignores malformed journal data and does not mutate input", () => {
    const add = op({ kind: "add", combatant: fighter() }, 1)
    const frozen = JSON.stringify(add)
    expect(normalizeOperation({ ...add, clock: NaN })).toBeNull()
    expect(
      normalizeOperation({ ...add, combatant: { ...fighter(), maxHp: 0 } }),
    ).toBeNull()
    expect(
      normalizeOperation({ ...add, kind: "settings", patch: { diceSides: 1 } }),
    ).toBeNull()
    expect(
      normalizeOperation({ ...add, kind: "hp", id: "a", delta: Infinity }),
    ).toBeNull()
    expect(
      reduceOperations([
        null,
        false,
        { schema: 2 },
        add,
        op({ kind: "hp", id: "a", delta: -50 }, 2),
      ]).combatants[0].hp,
    ).toBe(0)
    expect(JSON.stringify(add)).toBe(frozen)
  })

  it("sorts unrolled participants last in both directions and tie-breaks predictably", () => {
    const state = emptyState()
    state.combatants = [
      fighter("z"),
      { ...fighter("b"), initiative: 10, bonus: 2 },
      { ...fighter("a"), initiative: 10, bonus: 4 },
      { ...fighter("c"), initiative: 3 },
    ]
    expect(orderedCombatants(state).map(c => c.id)).toEqual(["a", "b", "c", "z"])
    state.settings.reverse = true
    expect(orderedCombatants(state).map(c => c.id)).toEqual(["c", "a", "b", "z"])
  })

  it("migrates existing shared journals to compact combat without losing the roster", () => {
    const roster = op({ kind: "add", combatant: fighter() }, 1)
    const legacy = op({ kind: "settings", patch: { playersCanAdvance: true } }, 2)
    const shared = op({ kind: "settings", patch: { gmMode: false } }, 3)
    const other = op({ kind: "settings", patch: { sound: false } }, 4)
    const original = reduceOperations([roster, legacy])
    expect(original.settings.gmMode).toBe(true)
    expect(original.opCount).toBe(2)
    const restored = reduceOperations([other, shared, roster, legacy])
    expect(restored.settings).toMatchObject({
      gmMode: true,
      sound: false,
      playersCanAdvance: true,
    })
    expect(restored.combatants).toEqual(original.combatants)
  })

  it("allows players to edit only after the GM selects the shared register", () => {
    const settings = emptyState().settings
    const player: Actor = {
      id: "bob",
      connectionId: "b",
      name: "Bob",
      color: "#000",
      role: "PLAYER",
    }
    expect(settings.gmMode).toBe(true)
    expect(canEdit(fighter(), player, settings)).toBe(false)
    expect(canControl(player, { ...settings, playersCanAdvance: true })).toBe(false)
    settings.gmMode = false
    expect(canEdit(fighter(), player, settings)).toBe(true)
    expect(canControl(player, settings)).toBe(false)
    settings.playerEdit = "own"
    expect(canEdit(fighter(), player, settings)).toBe(false)
    expect(canEdit(fighter(), { ...player, role: "GM" }, settings)).toBe(true)
  })
})
