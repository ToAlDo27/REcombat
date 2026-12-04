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

  it("keeps the shared register editable by everyone by default", () => {
    const settings = emptyState().settings
    const player: Actor = {
      id: "bob",
      connectionId: "b",
      name: "Bob",
      color: "#000",
      role: "PLAYER",
    }
    expect(canEdit(fighter(), player, settings)).toBe(true)
    expect(canControl(player, settings)).toBe(false)
    settings.playerEdit = "own"
    expect(canEdit(fighter(), player, settings)).toBe(false)
    expect(canEdit(fighter(), { ...player, role: "GM" }, settings)).toBe(true)
  })
})
