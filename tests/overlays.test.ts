import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Item, Text, Path } from "@owlbear-rodeo/sdk"
import { createOverlayRenderer } from "../src/overlays"
import { PREFIX, type Snapshot } from "../src/types"
import { tokenProfileFromCombatant } from "../src/tokenData"

vi.mock("@owlbear-rodeo/sdk", () => ({ default: {} }))

function fixture(): Snapshot {
  return {
    ready: true,
    loading: false,
    pending: 0,
    sceneKey: "scene-a",
    opCount: 2,
    tokenProfiles: {},
    removedTokenIds: [],
    actor: {
      id: "player",
      connectionId: "connection",
      name: "Player",
      role: "PLAYER",
      color: "#fff",
    },
    party: [],
    settings: {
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
    },
    combatants: [
      {
        id: "token:one",
        tokenId: "one",
        name: "Hero",
        ownerId: "player",
        initiative: 15,
        hp: 12,
        maxHp: 20,
        ac: 16,
        bonus: 2,
        faction: "pc",
      },
    ],
    turn: { active: true, combatantId: "token:one", round: 1, eventId: "turn-1" },
    items: [
      {
        id: "one",
        type: "IMAGE",
        name: "Hero",
        visible: true,
        locked: false,
        createdUserId: "player",
        lastModified: "now",
        lastModifiedUserId: "player",
        metadata: {},
        zIndex: 1,
        layer: "CHARACTER",
        position: { x: 200, y: 300 },
        rotation: 0,
        scale: { x: 1, y: 1 },
      },
    ],
  }
}

function host(initial: Item[] = []) {
  let items = structuredClone(initial)
  const local = {
    getItems: vi.fn(async () => structuredClone(items)),
    addItems: vi.fn(async (added: Item[]) => {
      items.push(...structuredClone(added))
    }),
    deleteItems: vi.fn(async (ids: string[]) => {
      items = items.filter(item => !ids.includes(item.id))
    }),
    updateItems: vi.fn(async (selected: Item[], update: (draft: Item[]) => void) => {
      // Like the SDK, array input itself is the Immer base for generated host patches.
      const before = structuredClone(selected)
      const draft = structuredClone(selected)
      update(draft)
      for (let index = 0; index < draft.length; index++) {
        const existing = items.find(item => item.id === draft[index].id)
        if (!existing) continue
        for (const key of Object.keys(draft[index])) {
          if (
            JSON.stringify((before[index] as unknown as Record<string, unknown>)[key]) !==
            JSON.stringify((draft[index] as unknown as Record<string, unknown>)[key])
          ) {
            Object.assign(existing, {
              [key]: (draft[index] as unknown as Record<string, unknown>)[key],
            })
          }
        }
      }
    }),
  }
  const shared = {
    getItemBounds: vi.fn(async () => ({
      min: { x: 150, y: 250 },
      max: { x: 250, y: 350 },
      center: { x: 200, y: 300 },
      width: 100,
      height: 100,
    })),
    addItems: vi.fn(),
    updateItems: vi.fn(),
    deleteItems: vi.fn(),
  }
  return { sdk: { scene: { local, items: shared } }, local, shared, items: () => items }
}

const named = (items: Item[], kind: string) =>
  items.find(i => i.name === "REcombat · " + kind)!

describe("local token overlays", () => {
  beforeEach(() => vi.restoreAllMocks())

  it("shows pictograms with separate source counts and cleans them up with the token", async () => {
    const state = fixture()
    state.combatants[0].conditions = [
      {
        id: "one",
        condition: "poisoned",
        source: "яд",
        duration: 2,
        remaining: 2,
        timing: "round",
      },
      {
        id: "two",
        condition: "poisoned",
        source: "ловушка",
        duration: null,
        remaining: null,
        timing: "round",
      },
      {
        id: "curse",
        condition: "cursed",
        source: "",
        duration: null,
        remaining: null,
        timing: "round",
      },
    ]
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() =>
      expect(
        (named(mock.items(), "condition-count-poisoned") as Text)?.text.plainText,
      ).toBe("2"),
    )
    expect(named(mock.items(), "condition-icon-poisoned")).toMatchObject({
      type: "PATH",
      attachedTo: "one",
      disableHit: true,
    })
    expect(
      (named(mock.items(), "condition-icon-poisoned") as Path).commands.length,
    ).toBeGreaterThan(0)
    expect(named(mock.items(), "condition-icon-cursed")).toMatchObject({
      type: "PATH",
      attachedTo: "one",
    })
    expect(mock.items().some(item => item.name.includes("condition-label-"))).toBe(false)
    expect(mock.items().some(item => item.name.endsWith("condition-count-cursed"))).toBe(
      false,
    )
    expect(named(mock.items(), "condition-cursed").attachedTo).toBe("one")
    const updated = structuredClone(state)
    updated.combatants[0].conditions = updated.combatants[0].conditions!.filter(
      effect => effect.id !== "two",
    )
    const iconId = named(mock.items(), "condition-icon-poisoned").id
    renderer.render(updated)
    await vi.waitFor(() =>
      expect(
        mock.items().some(item => item.name.endsWith("condition-count-poisoned")),
      ).toBe(false),
    )
    expect(named(mock.items(), "condition-icon-poisoned").id).toBe(iconId)
    renderer.render({ ...state, combatants: [], removedTokenIds: ["one"] })
    await vi.waitFor(() => expect(mock.items()).toEqual([]))
    await renderer.destroy()
  })

  it("shows and updates the exhaustion level on its icon", async () => {
    const state = fixture()
    state.combatants[0].conditions = [
      {
        id: "exhaustion",
        condition: "exhaustion",
        source: "",
        duration: null,
        remaining: null,
        timing: "round",
        level: 3,
      },
    ]
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() =>
      expect(
        (named(mock.items(), "condition-count-exhaustion") as Text)?.text.plainText,
      ).toBe("3"),
    )
    expect(named(mock.items(), "condition-icon-exhaustion").type).toBe("PATH")
    const updated = structuredClone(state)
    updated.combatants[0].conditions![0].level = 4
    renderer.render(updated)
    await vi.waitFor(() =>
      expect(
        (named(mock.items(), "condition-count-exhaustion") as Text)?.text.plainText,
      ).toBe("4"),
    )
    await renderer.destroy()
  })

  it("renders shared guesses only as amber approximate local badges for other players", async () => {
    const state = fixture()
    state.settings.gmMode = true
    state.combatants[0].ownerId = "owner"
    state.combatants[0].statsHidden = true
    state.combatants[0].hp = 1
    state.items[0].createdUserId = "owner"
    state.estimates = { "token:one": { hp: 20, ac: 12 } }
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => {
      expect((named(mock.items(), "hp-estimate") as Text)?.text.plainText).toBe("≈20")
      expect((named(mock.items(), "shield-estimate") as Text)?.text.plainText).toBe("≈12")
    })
    expect(named(mock.items(), "hp-value")).toBeUndefined()
    expect(named(mock.items(), "shield-value")).toBeUndefined()
    expect((named(mock.items(), "shield") as Path).style.fillColor).toBe("#94703b")
    expect((named(mock.items(), "hp-fill") as Path).style.fillColor).toBe("#ff453c")
    expect(mock.shared.updateItems).not.toHaveBeenCalled()
    const changed = structuredClone(state)
    changed.estimates = { "token:one": { hp: 0 } }
    renderer.render(changed)
    await vi.waitFor(() => {
      expect((named(mock.items(), "hp-estimate") as Text)?.text.plainText).toBe("≈0")
      expect(named(mock.items(), "shield-estimate")).toBeUndefined()
      expect(named(mock.items(), "shield")).toBeUndefined()
    })
    renderer.render({ ...state, actor: { ...state.actor!, role: "GM" } })
    await vi.waitFor(() => {
      expect((named(mock.items(), "hp-value") as Text)?.text.plainText).toBe("1/20")
      expect((named(mock.items(), "shield-value") as Text)?.text.plainText).toBe("16")
      expect(named(mock.items(), "hp-estimate")).toBeUndefined()
      expect(named(mock.items(), "shield-estimate")).toBeUndefined()
    })
    renderer.render({ ...state, actor: { ...state.actor!, id: "owner" } })
    await vi.waitFor(() =>
      expect((named(mock.items(), "hp-value") as Text)?.text.plainText).toBe("1/20"),
    )
    renderer.render({
      ...state,
      settings: { ...state.settings, showHp: false, showAc: false },
    })
    await vi.waitFor(() => {
      expect(named(mock.items(), "hp-estimate")).toBeUndefined()
      expect(named(mock.items(), "shield-estimate")).toBeUndefined()
    })
    await renderer.destroy()
  })
  it("shows temporary AC on a blue shield and restores the steel shield after expiry", async () => {
    const state = fixture()
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(9))
    expect((named(mock.items(), "shield") as Path).style.fillColor).toBe("#607180")
    const affected = structuredClone(state)
    affected.combatants[0].temporaryAc = { value: 21, duration: 2, remaining: 2 }
    renderer.render(affected)
    await vi.waitFor(() =>
      expect((named(mock.items(), "shield") as Path).style.fillColor).toBe("#2375c4"),
    )
    expect((named(mock.items(), "shield-value") as Text).text.plainText).toBe("21")
    const expired = structuredClone(affected)
    expired.combatants[0].temporaryAc = null
    renderer.render(expired)
    await vi.waitFor(() =>
      expect((named(mock.items(), "shield") as Path).style.fillColor).toBe("#607180"),
    )
    expect((named(mock.items(), "shield-value") as Text).text.plainText).toBe("16")
    await renderer.destroy()
  })

  it("shows unavailable LSS values instead of stale HP or AC on the map", async () => {
    const state = fixture()
    state.combatants[0].lss = {
      characterId: "65400000000000000000ab01",
      url: "https://longstoryshort.app/characters/digital/65400000000000000000ab01/",
      sync: true,
      provider: "character-api",
      unavailable: ["hp", "ac"],
    }
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() =>
      expect((named(mock.items(), "hp-value") as Text)?.text.plainText).toBe("—/—"),
    )
    expect((named(mock.items(), "shield-value") as Text).text.plainText).toBe("—")
    const corrected = structuredClone(state)
    corrected.combatants[0].lss!.unavailable = ["tempHp"]
    renderer.render(corrected)
    await vi.waitFor(() =>
      expect((named(mock.items(), "hp-value") as Text)?.text.plainText).toBe("12/20 +?"),
    )
    expect((named(mock.items(), "shield-value") as Text).text.plainText).toBe("16")
    await renderer.destroy()
  })

  it("shows a configured token's HP/AC before combat and hides all its badges after roster removal", async () => {
    const state = fixture()
    state.tokenProfiles.one = tokenProfileFromCombatant(state.combatants[0])
    state.combatants = []
    state.turn.active = false
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(6))
    expect((named(mock.items(), "hp-value") as Text).text.plainText).toBe("12/20")
    expect(mock.items()[0].attachedTo).toBe("one")
    renderer.render({ ...state, removedTokenIds: ["one"] })
    await vi.waitFor(() => expect(mock.items()).toEqual([]))
    await renderer.destroy()
  })

  it("renders host-sized HP/AC and an attached halo without changing any shared token", async () => {
    const state = fixture()
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(9))
    const label = named(mock.items(), "hp-value") as Text
    const halo = named(mock.items(), "turn-mark") as Path
    expect(label.text.plainText).toBe("12/20")
    expect((named(mock.items(), "shield-value") as Text).text.plainText).toBe("16")
    expect(label.attachedTo).toBe("one")
    expect(label.position.y).toBeGreaterThan(350)
    expect(halo.position.x).toBe(200)
    expect(halo.position.y).toBeLessThan(250)
    expect(halo.commands.length).toBeGreaterThan(0)
    expect(mock.shared.getItemBounds).toHaveBeenCalledWith(["one"])
    expect(mock.shared.addItems).not.toHaveBeenCalled()
    expect(mock.shared.updateItems).not.toHaveBeenCalled()
    expect(mock.shared.deleteItems).not.toHaveBeenCalled()
    await renderer.destroy()
    expect(mock.items()).toHaveLength(0)
  })

  it("updates stats in place, caches unchanged geometry, and follows new host bounds", async () => {
    const state = fixture()
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(9))
    const labelId = named(mock.items(), "hp-value")!.id
    const changed = structuredClone(state)
    changed.combatants[0].hp = 4
    renderer.render(changed)
    await vi.waitFor(() =>
      expect(
        (mock.items().find(item => item.id === labelId) as Text).text.plainText,
      ).toContain("4/20"),
    )
    expect(mock.shared.getItemBounds).toHaveBeenCalledTimes(1)
    expect(mock.local.addItems).toHaveBeenCalledTimes(1)
    const moved = structuredClone(changed)
    moved.items[0].position.x = 800
    mock.shared.getItemBounds.mockResolvedValueOnce({
      min: { x: 750, y: 250 },
      max: { x: 850, y: 350 },
      center: { x: 800, y: 300 },
      width: 100,
      height: 100,
    })
    renderer.render(moved)
    await vi.waitFor(() =>
      expect(mock.items().find(item => item.id === labelId)!.position.x).toBeCloseTo(
        800 - ((13 + 48) * 100) / 150,
      ),
    )
    await renderer.destroy()
  })

  it("moves every marker when the host still reports the previous token bounds", async () => {
    const state = fixture()
    state.combatants[0].conditions = [
      {
        id: "poison",
        condition: "poisoned",
        source: "",
        duration: null,
        remaining: null,
        timing: "round",
      },
    ]
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(11))
    const original = new Map(mock.items().map(item => [item.name, { ...item.position }]))
    // getItemBounds deliberately stays at the old location, as can happen
    // when the scene notification arrives before the host's bounds update.
    const moved = structuredClone(state)
    moved.items[0].position = { x: 800, y: 180 }
    renderer.render(moved)
    await vi.waitFor(() => {
      for (const item of mock.items()) {
        const before = original.get(item.name)!
        expect(item.position.x).toBeCloseTo(before.x + 600)
        expect(item.position.y).toBeCloseTo(before.y - 120)
      }
    })
    expect(
      mock
        .items()
        .map(item => item.name)
        .sort(),
    ).toEqual([...original.keys()].sort())
    expect(mock.shared.getItemBounds).toHaveBeenCalledTimes(1)

    // A burst of movement must converge on the final position, and returning
    // to the start must not accumulate a second copy of the displacement.
    for (const position of [
      { x: 300, y: 450 },
      { x: 430, y: 120 },
      { x: 200, y: 300 },
    ]) {
      const step = structuredClone(state)
      step.items[0].position = position
      renderer.render(step)
    }
    await vi.waitFor(() => {
      for (const item of mock.items()) {
        const before = original.get(item.name)!
        expect(item.position.x).toBeCloseTo(before.x)
        expect(item.position.y).toBeCloseTo(before.y)
      }
    })
    expect(mock.items()).toHaveLength(original.size)
    expect(mock.shared.getItemBounds).toHaveBeenCalledTimes(1)
    await renderer.destroy()
  })

  it("recalculates bounds after a token is resized or rotated", async () => {
    const state = fixture()
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(9))
    const before = named(mock.items(), "hp-value").position
    const resized = structuredClone(state)
    resized.items[0].position = { x: 400, y: 500 }
    resized.items[0].scale = { x: 2, y: 1 }
    resized.items[0].rotation = 90
    mock.shared.getItemBounds.mockResolvedValueOnce({
      min: { x: 350, y: 400 },
      max: { x: 450, y: 600 },
      center: { x: 400, y: 500 },
      width: 100,
      height: 200,
    })
    renderer.render(resized)
    await vi.waitFor(() => expect(mock.shared.getItemBounds).toHaveBeenCalledTimes(2))
    await vi.waitFor(() =>
      expect(named(mock.items(), "hp-value").position.y).toBeGreaterThan(before.y + 200),
    )
    await renderer.destroy()
  })

  it("discards a late bounds response for a token that moved during a resize", async () => {
    const state = fixture()
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(9))
    const before = { ...named(mock.items(), "hp-value").position }
    const oldBox = await mock.shared.getItemBounds()
    let finish!: (box: typeof oldBox) => void
    mock.shared.getItemBounds.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve
        }),
    )
    mock.shared.getItemBounds.mockResolvedValueOnce({
      ...oldBox,
      min: { x: 750, y: 130 },
      max: { x: 850, y: 230 },
      center: { x: 800, y: 180 },
    })
    const resized = structuredClone(state)
    resized.items[0].rotation = 90
    renderer.render(resized)
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    const moved = structuredClone(resized)
    moved.items[0].position = { x: 800, y: 180 }
    renderer.render(moved)
    finish(oldBox)
    await vi.waitFor(() => {
      const current = named(mock.items(), "hp-value").position
      expect(current.x).toBeCloseTo(before.x + 600)
      expect(current.y).toBeCloseTo(before.y - 120)
    })
    expect(mock.shared.getItemBounds).toHaveBeenCalledTimes(4)
    await renderer.destroy()
  })

  it("omits invisible tokens and hidden NPC stats for players", async () => {
    const state = fixture()
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    state.items[0].visible = false
    renderer.render(state)
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(mock.items()).toEqual([])
    expect(mock.shared.getItemBounds).not.toHaveBeenCalled()
    const npc = fixture()
    npc.combatants[0].faction = "npc"
    npc.settings.hideNpcStats = true
    renderer.render(npc)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(3))
    expect(mock.items()[0].type).toBe("PATH")
    const gm = structuredClone(npc)
    gm.actor!.role = "GM"
    renderer.render(gm)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(9))
    await renderer.destroy()
  })

  it("discards stale bounds results and removes only REcombat overlays on startup", async () => {
    const token = fixture().items[0]
    const stale = {
      ...token,
      id: "stale-local",
      metadata: { [`${PREFIX}/overlay`]: { owner: "old" } },
    }
    const foreign = { ...token, id: "other-extension" }
    const mock = host([stale, foreign])
    const renderer = createOverlayRenderer(mock.sdk as never)
    let release:
      | ((value: {
          min: { x: number; y: number }
          max: { x: number; y: number }
          center: { x: number; y: number }
          width: number
          height: number
        }) => void)
      | undefined
    mock.shared.getItemBounds.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve
        }),
    )
    renderer.render(fixture())
    await vi.waitFor(() => expect(release).toBeDefined())
    const changed = fixture()
    changed.settings.showHp = false
    changed.settings.showAc = false
    changed.settings.highlight = false
    renderer.render(changed)
    release!({
      min: { x: 150, y: 250 },
      max: { x: 250, y: 350 },
      center: { x: 200, y: 300 },
      width: 100,
      height: 100,
    })
    await vi.waitFor(() =>
      expect(mock.local.getItems.mock.calls.length).toBeGreaterThan(1),
    )
    expect(mock.items().map(item => item.id)).toEqual(["other-extension"])
    expect(mock.local.addItems).not.toHaveBeenCalled()
    await renderer.destroy()
    expect(mock.items()).toHaveLength(1)
  })

  it("reconciles a reopened scene and removes the previous turn halo", async () => {
    const state = fixture()
    const mock = host()
    const renderer = createOverlayRenderer(mock.sdk as never)
    renderer.render(state)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(9))
    renderer.render({ ...state, ready: false })
    await new Promise(resolve => setTimeout(resolve, 5))
    const reopened = structuredClone(state)
    reopened.sceneKey = "scene-b"
    reopened.turn.active = false
    renderer.render(reopened)
    await vi.waitFor(() => expect(mock.items()).toHaveLength(6))
    expect(named(mock.items(), "hp-value").type).toBe("TEXT")
    await renderer.destroy()
  })
})
