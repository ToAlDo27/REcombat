import { describe, expect, it } from "vitest"
import { CONDITIONS } from "../src/conditions"
import { normalizeLssLink } from "../src/lss"
import {
  conditionAction,
  conditionConfirmed,
  isSheetCondition,
  mergeSheetConditions,
  readSheetStatuses,
  validConditionAction,
  visibleConditions,
} from "../src/lssConditions"
import { newLssParticipant } from "../src/lssParticipants"
import { reduceOperations } from "../src/model"
import type { ConditionEffect, LssLink, Operation } from "../src/types"

const characterId = "65400000000000000000ab01"
const sheet = (props: Partial<LssLink> = {}): LssLink =>
  normalizeLssLink({
    characterId,
    provider: "character-api",
    sync: true,
    snapshotVersion: 1,
    ...props,
  })!
const local: ConditionEffect = {
  id: "local",
  condition: "poisoned",
  source: "Ловушка",
  duration: 3,
  remaining: 2,
  timing: "round",
}

describe("Character API conditions", () => {
  it("uses only documented codes, never sheet labels, custom icons or effects", () => {
    const all = CONDITIONS.map(def => def.id).filter(isSheetCondition)
    expect(all).toHaveLength(14)
    expect(readSheetStatuses(all.map(id => ({ kind: "condition", id })))).toHaveLength(14)
    const statuses = readSheetStatuses([
      {
        kind: "condition",
        id: "prone",
        locked: true,
        name: "Слепота",
        icon: "untrusted",
      },
      { kind: "condition", id: "prone", locked: false },
      { kind: "effect", id: "blinded" },
      { kind: "condition", id: "unknown" },
      { kind: "condition", id: "cursed" },
    ])
    expect(statuses).toEqual([{ id: "prone", locked: true }])
    expect(sheet({ statuses, exhaustion: 0 })).toMatchObject({ statuses, exhaustion: 0 })
    for (const data of [
      undefined,
      null,
      ["prone"],
      [{ kind: "condition", id: "prone", locked: 1 }],
    ])
      expect(readSheetStatuses(data)).toBeUndefined()
    expect(readSheetStatuses([])).toEqual([])
  })

  it("sends a single supported flag or exact level, with no source or timer fields", () => {
    for (const id of CONDITIONS.map(def => def.id).filter(isSheetCondition)) {
      expect(conditionAction(id, true)).toEqual({ type: "condition.add", condition: id })
      expect(conditionAction(id, false)).toEqual({
        type: "condition.remove",
        condition: id,
      })
      expect(validConditionAction(conditionAction(id, true))).toBe(true)
    }
    expect(conditionAction("exhaustion", false)).toEqual({
      type: "exhaustion.set",
      value: 0,
    })
    expect(
      conditionConfirmed({ exhaustion: 6 }, conditionAction("exhaustion", true, 6)),
    ).toBe(true)
    expect(conditionConfirmed({}, conditionAction("prone", false))).toBe(false)
    expect(
      conditionConfirmed(
        { statuses: [{ id: "prone", locked: true }] },
        conditionAction("prone", false),
      ),
    ).toBe(false)
    expect(() => conditionAction("cursed", true)).toThrow()
    for (const action of [
      { type: "condition.add", condition: "exhaustion" },
      { type: "condition.remove", condition: "cursed" },
      { type: "condition.remove", condition: "prone", source: "Не передавать" },
      ...[-1, 2.1, 7, "3", null].map(value => ({ type: "exhaustion.set", value })),
    ])
      expect(validConditionAction(action)).toBe(false)
  })

  it("keeps local sources, absent fields and timers independent of fresh sheet changes", () => {
    const row = newLssParticipant({ characterId, name: "Гоблин" }, "gm")
    row.conditions = [local]
    row.lss = sheet({ statuses: [{ id: "poisoned" }], exhaustion: 2 })
    mergeSheetConditions(row)
    const linked = row.conditions.find(
      e => e.condition === "poisoned" && e.lssId === characterId,
    )!
    Object.assign(linked, { duration: 4, remaining: 3, source: "Яд" })
    row.lss = sheet({ snapshotVersion: 2, exhaustion: 4 })
    mergeSheetConditions(row)
    expect(row.conditions).toHaveLength(3)
    expect(row.conditions).toContainEqual({
      ...linked,
      duration: 4,
      remaining: 3,
      source: "Яд",
    })
    expect(row.conditions[0]).toMatchObject({ condition: "exhaustion", level: 4 })
    row.lss = sheet({ snapshotVersion: 3, exhaustion: 0, statuses: [] })
    mergeSheetConditions(row)
    expect(row.conditions).toEqual([local])
  })

  it("keeps a failed timeout visible through unrelated health updates and accepts later reapplication", () => {
    const row = newLssParticipant({ characterId, name: "Гоблин" }, "gm")
    row.conditions = [{ ...local, remaining: 0, lssId: characterId }]
    const before = sheet({ statuses: [{ id: "poisoned" }] })
    row.lss = sheet({ ...before, snapshotVersion: 2 })
    mergeSheetConditions(row, before)
    expect(visibleConditions(row)).toMatchObject([
      { awaitingRemoval: true, source: "Ловушка" },
    ])
    const removed = sheet({ statuses: [], snapshotVersion: 3 })
    row.lss = removed
    mergeSheetConditions(row, before)
    expect(visibleConditions(row)).toEqual([])
    row.lss = sheet({ ...before, snapshotVersion: 4 })
    mergeSheetConditions(row, removed)
    expect(visibleConditions(row)).toMatchObject([
      { source: "", condition: "poisoned", lssId: characterId },
    ])
  })

  it("ignores older snapshots and keeps the remaining sources after making a sheet local", () => {
    const row = newLssParticipant({ characterId, name: "Гоблин" }, "gm")
    const { id } = row
    const ops: Operation[] = [
      { kind: "add", combatant: row, clock: 1 },
      {
        kind: "patch",
        id,
        patch: { lss: sheet({ statuses: [{ id: "poisoned" }], snapshotVersion: 2 }) },
        clock: 2,
      },
      {
        kind: "patch",
        id,
        patch: { lss: sheet({ statuses: [], snapshotVersion: 1 }) },
        clock: 3,
      },
      { kind: "lssState", id, mode: "pause", characterId, clock: 4 },
      { kind: "lssState", id, mode: "local", characterId, clock: 5 },
      {
        kind: "patch",
        id,
        patch: { lss: sheet({ statuses: [], snapshotVersion: 3 }) },
        clock: 6,
      },
    ].map(
      op =>
        ({
          ...op,
          schema: 1,
          actorId: "gm",
          idempotencyId: "sync-" + op.clock,
        }) as Operation,
    )
    const state = reduceOperations(ops)
    expect(state.combatants[0].lss).toBeNull()
    expect(state.combatants[0].conditions).toMatchObject([{ condition: "poisoned" }])
    expect(state.combatants[0].conditions![0].lssId).toBeUndefined()
    expect(state.conditionEvents?.map(e => e.action)).toEqual(["added"])
  })
})
