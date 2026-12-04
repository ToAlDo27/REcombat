import { describe, expect, it } from "vitest"
import type { Item } from "@owlbear-rodeo/sdk"
import {
  normalizeTokenPatch,
  readTokenProfile,
  TOKEN_CONDITIONS_KEY,
  TOKEN_DATA_KEY,
  tokenConditionMetadata,
  tokenMetadata,
} from "../src/tokenData"

describe("portable token profiles", () => {
  it("keeps conditions in a separate portable key compatible with older token writers", () => {
    const item = { name: "Token", metadata: {} } as Item
    const effect = {
      id: "curse",
      condition: "cursed" as const,
      source: "кольцо",
      timing: "round" as const,
      duration: null,
      remaining: null,
    }
    const profile = { ...readTokenProfile(item), conditions: [effect] }
    item.metadata[TOKEN_DATA_KEY] = tokenMetadata(profile)
    item.metadata[TOKEN_CONDITIONS_KEY] = tokenConditionMetadata(profile)
    expect(item.metadata[TOKEN_DATA_KEY]).not.toHaveProperty("conditions")
    // Older versions update only the standard profile and preserve sibling metadata keys.
    item.metadata = {
      ...item.metadata,
      [TOKEN_DATA_KEY]: { ...tokenMetadata(profile), hp: 7 },
    }
    expect(readTokenProfile(item)).toMatchObject({ hp: 7, conditions: [effect] })
  })
  it("reads valid data, clamps HP and defaults invalid metadata safely", () => {
    const item = { name: "Token", metadata: {} } as Item
    const profile = readTokenProfile(item, "pc")
    expect(profile).toMatchObject({ name: "Token", faction: "pc", initiative: null })
    item.metadata[TOKEN_DATA_KEY] = tokenMetadata({ ...profile, hp: 90, maxHp: 30 })
    expect(readTokenProfile(item).hp).toBe(30)
    item.metadata[TOKEN_DATA_KEY] = { schema: 999, name: "Invalid" }
    expect(readTokenProfile(item).name).toBe("Token")
  })

  it("rejects invalid stats and arbitrary LSS URLs, and accepts cleared/inherited values", () => {
    expect(normalizeTokenPatch({ maxHp: 0 })).toBeNull()
    expect(normalizeTokenPatch({ initiative: Infinity })).toBeNull()
    expect(
      normalizeTokenPatch({ lss: { url: "https://example.com/evil", sync: true } }),
    ).toBeNull()
    expect(normalizeTokenPatch({ lss: null, rollMode: null, initiative: null })).toEqual({
      lss: null,
      rollMode: null,
      initiative: null,
    })
  })

  it("validates and preserves a temporary AC and its remaining rounds", () => {
    const effect = { value: 0, duration: 3, remaining: 2 }
    expect(normalizeTokenPatch({ temporaryAc: effect })).toEqual({ temporaryAc: effect })
    expect(normalizeTokenPatch({ temporaryAc: null })).toEqual({ temporaryAc: null })
    for (const invalid of [
      { ...effect, value: 41 },
      { ...effect, value: 1.5 },
      { ...effect, remaining: 0 },
      { ...effect, remaining: 4 },
      { ...effect, duration: 0 },
    ])
      expect(normalizeTokenPatch({ temporaryAc: invalid })).toBeNull()
  })
})
