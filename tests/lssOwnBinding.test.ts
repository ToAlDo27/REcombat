import { describe, expect, it, vi } from "vitest"
import { ownBindingTarget } from "../src/lssOwnBinding"
import { newLssParticipant } from "../src/lssParticipants"
import type { Snapshot } from "../src/types"

vi.mock("@owlbear-rodeo/sdk", () => ({ default: {} }))

describe("player self-binding", () => {
  const row = {
    ...newLssParticipant({ characterId: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "Hero" }, "gm"),
    assignedOwnerId: "alice",
  }
  const item = {
    id: "token",
    visible: true,
    type: "IMAGE",
    layer: "CHARACTER",
    createdUserId: "alice",
    metadata: {},
  }
  const state = {
    combatants: [row],
    items: [item],
    tokenProfiles: {},
  } as unknown as Snapshot
  it("allows only the assigned player and their own visible unlinked token", () => {
    expect(ownBindingTarget(state, "alice", row.id, item.id)?.characterId).toBe(
      "aaaaaaaaaaaaaaaaaaaaaaaa",
    )
    expect(ownBindingTarget(state, "bob", row.id, item.id)).toBeNull()
    expect(
      ownBindingTarget(
        { ...state, items: [{ ...item, visible: false }] } as unknown as Snapshot,
        "alice",
        row.id,
        item.id,
      ),
    ).toBeNull()
    expect(
      ownBindingTarget(
        { ...state, items: [{ ...item, createdUserId: "bob" }] } as unknown as Snapshot,
        "alice",
        row.id,
        item.id,
      ),
    ).toBeNull()
  })
})
