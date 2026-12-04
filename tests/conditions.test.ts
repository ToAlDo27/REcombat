import { describe, expect, it } from "vitest"
import { normalizeOperation, reduceOperations } from "../src/model"
import type { Combatant, Command, ConditionEffect, Operation } from "../src/types"
import { tokenProfileFromCombatant } from "../src/tokenData"

const fighter = (id: string, tokenId?: string): Combatant => ({
  id,
  ...(tokenId ? { tokenId } : {}),
  name: id,
  ownerId: "alice",
  initiative: 10,
  bonus: 0,
  hp: 10,
  maxHp: 10,
  ac: 10,
  faction: "pc",
})
const op = (
  command: Command,
  clock: number,
  id: string,
  actorId = "alice",
): Operation => ({ ...command, clock, actorId, idempotencyId: id, schema: 1 })
const effect = (
  id: string,
  timing: ConditionEffect["timing"],
  duration: number | null,
): ConditionEffect => ({
  id,
  condition: "poisoned",
  source: id,
  timing,
  duration,
  remaining: duration,
})

describe("condition journal", () => {
  it("preserves simultaneous sources, expires by event, and restores them on Previous", () => {
    const hero = fighter("hero", "token-a")
    const target = { tokenId: "token-a", base: tokenProfileFromCombatant(hero) }
    const operations: Operation[] = [
      op({ kind: "add", combatant: hero }, 1, "add-a"),
      op({ kind: "add", combatant: fighter("other") }, 2, "add-b"),
      op(
        {
          kind: "turn",
          active: true,
          combatantId: "hero",
          round: 1,
          expectedEventId: null,
        },
        3,
        "start",
      ),
      op(
        { kind: "conditionAdd", target, effect: effect("round", "round", 2) },
        4,
        "poison-a",
      ),
      op(
        { kind: "conditionAdd", target, effect: effect("end", "end", 1) },
        4,
        "poison-b",
        "bob",
      ),
      op(
        {
          kind: "turn",
          active: true,
          combatantId: "other",
          round: 1,
          expectedEventId: "start",
          direction: 1,
        },
        5,
        "next",
      ),
    ]
    let result = reduceOperations([...operations].reverse())
    expect(result.combatants[0].conditions?.map(item => item.id)).toEqual(["round"])
    expect(
      result.conditionEvents?.some(
        event => event.action === "expired" && event.source === "end",
      ),
    ).toBe(true)
    operations.push(
      op(
        {
          kind: "turn",
          active: true,
          combatantId: "hero",
          round: 2,
          expectedEventId: "next",
          direction: 1,
        },
        6,
        "round2",
      ),
    )
    result = reduceOperations(operations)
    expect(result.tokenProfiles["token-a"].conditions?.[0].remaining).toBe(1)
    operations.push(
      op(
        {
          kind: "turn",
          active: true,
          combatantId: "other",
          round: 1,
          expectedEventId: "round2",
          direction: -1,
        },
        7,
        "back1",
      ),
    )
    operations.push(
      op(
        {
          kind: "turn",
          active: true,
          combatantId: "hero",
          round: 1,
          expectedEventId: "back1",
          direction: -1,
        },
        8,
        "back2",
      ),
    )
    result = reduceOperations(operations)
    expect(result.combatants[0].conditions).toEqual([
      effect("round", "round", 2),
      effect("end", "end", 1),
    ])
    expect(
      result.conditionEvents?.some(
        event => event.action === "restored" && event.source === "end",
      ),
    ).toBe(true)
    operations.push(
      op({ kind: "conditionRemove", target, effectId: "round" }, 9, "remove-one"),
    )
    result = reduceOperations(operations)
    expect(result.combatants[0].conditions?.map(item => item.source)).toEqual(["end"])
    expect(result.tokenProfiles["token-a"].conditions?.map(item => item.source)).toEqual([
      "end",
    ])
  })

  it("handles start-of-turn timing and a lasting curse on a token outside combat", () => {
    const hero = fighter("hero", "token-a")
    const target = { tokenId: "token-a", base: tokenProfileFromCombatant(hero) }
    const curse: ConditionEffect = {
      ...effect("curse", "round", null),
      condition: "cursed",
    }
    const startEffect = effect("start-effect", "start", 1)
    const values: Operation[] = [
      op({ kind: "conditionAdd", target, effect: curse }, 1, "curse-op"),
      op({ kind: "conditionAdd", target, effect: startEffect }, 2, "start-effect-op"),
      op({ kind: "add", combatant: hero }, 3, "add"),
      op(
        {
          kind: "turn",
          active: true,
          combatantId: "hero",
          round: 1,
          expectedEventId: null,
        },
        4,
        "start",
      ),
    ]
    const result = reduceOperations(values)
    expect(result.combatants[0].conditions).toEqual([curse])
    expect(result.tokenProfiles["token-a"].conditions).toEqual([curse])
    expect(result.conditionEvents?.at(-1)?.action).toBe("expired")
  })

  it("rejects malformed condition data and keeps exhaustion within levels 1–6", () => {
    const target = { id: "hero" }
    const base = op(
      { kind: "conditionAdd", target, effect: effect("one", "round", 2) },
      1,
      "one",
    )
    expect(
      normalizeOperation({ ...base, effect: { ...base.effect, duration: -1 } }),
    ).toBeNull()
    expect(
      normalizeOperation({
        ...base,
        effect: { ...base.effect, condition: "exhaustion", level: 7 },
      }),
    ).toBeNull()
    expect(
      normalizeOperation({ ...base, effect: { ...base.effect, condition: "unknown" } }),
    ).toBeNull()
    expect(
      normalizeOperation({
        ...base,
        effect: { ...base.effect, condition: "exhaustion", level: 6 },
      }),
    ).not.toBeNull()
  })

  it("edits one field without resetting the remaining time or another source", () => {
    const hero = fighter("hero")
    const target = { id: "hero" }
    const values: Operation[] = [
      op({ kind: "add", combatant: hero }, 1, "add"),
      op(
        {
          kind: "turn",
          active: true,
          combatantId: "hero",
          round: 1,
          expectedEventId: null,
        },
        2,
        "start",
      ),
      op(
        { kind: "conditionAdd", target, effect: effect("one", "round", 2) },
        3,
        "condition",
      ),
      op(
        {
          kind: "turn",
          active: true,
          combatantId: "hero",
          round: 2,
          expectedEventId: "start",
          direction: 1,
        },
        4,
        "next",
      ),
      op(
        {
          kind: "conditionUpdate",
          target,
          effectId: "one",
          patch: { source: "новый источник" },
        },
        5,
        "edit",
      ),
    ]
    let result = reduceOperations(values)
    expect(result.combatants[0].conditions?.[0]).toMatchObject({
      remaining: 1,
      duration: 2,
      source: "новый источник",
    })
    values.push(
      op(
        { kind: "conditionUpdate", target, effectId: "one", patch: { duration: 3 } },
        6,
        "extend",
      ),
    )
    result = reduceOperations(values)
    expect(result.combatants[0].conditions?.[0]).toMatchObject({
      remaining: 3,
      duration: 3,
      source: "новый источник",
    })
    expect(result.conditionEvents?.at(-1)?.action).toBe("updated")
  })

  it("keeps at most 64 active effects while allowing an exhaustion level to be replaced", () => {
    const target = { id: "hero" }
    const initial: Operation[] = [
      op({ kind: "add", combatant: fighter("hero") }, 1, "add"),
    ]
    for (let i = 0; i < 63; i++)
      initial.push(
        op(
          { kind: "conditionAdd", target, effect: effect(`effect-${i}`, "round", null) },
          i + 2,
          `op-${i}`,
        ),
      )
    const exhaustion: ConditionEffect = {
      ...effect("exhaustion-1", "round", null),
      condition: "exhaustion",
      level: 1,
    }
    initial.push(
      op({ kind: "conditionAdd", target, effect: exhaustion }, 65, "exhaustion-1"),
    )
    const second = { ...exhaustion, id: "exhaustion-2", level: 2 }
    initial.push(op({ kind: "conditionAdd", target, effect: second }, 66, "exhaustion-2"))
    initial.push(
      op(
        { kind: "conditionAdd", target, effect: effect("overflow", "round", null) },
        67,
        "overflow",
      ),
    )
    const effects = reduceOperations(initial).combatants[0].conditions!
    expect(effects).toHaveLength(64)
    expect(effects.find(item => item.condition === "exhaustion")?.level).toBe(2)
    expect(effects.some(item => item.id === "overflow")).toBe(false)
  })
})
