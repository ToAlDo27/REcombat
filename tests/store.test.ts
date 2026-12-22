// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Item, Metadata, Player } from "@owlbear-rodeo/sdk"
import { CombatStore, type CombatSDK } from "../src/store"
import { PREFIX, type Command, type Operation } from "../src/types"
import { TOKEN_DATA_KEY } from "../src/tokenData"
import { sharedRegister } from "./sharedRegister"

type Callback<T> = (value: T) => void
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
const token = (id: string, visible = true): Item =>
  ({ id, name: id, type: "IMAGE", layer: "CHARACTER", visible }) as Item
const listen = <T>(set: Set<Callback<T>>, callback: Callback<T>) => {
  set.add(callback)
  return () => {
    set.delete(callback)
  }
}

class SceneHub {
  metadata: Metadata = {}
  items: Item[] = [token("a"), token("b"), token("c")]
  clients: Client[] = []
  writes: Metadata[] = []
  heldWrites: (() => void)[] = []
  holdWrites = false
  failNext = false
  failNextItems = false
  itemWrites: Item[][] = []
  client(id: string, role: "GM" | "PLAYER" = "PLAYER") {
    const client = new Client(this, id, role)
    this.clients.push(client)
    return client
  }
  broadcast() {
    for (const client of this.clients)
      for (const callback of client.metadataListeners) callback(clone(this.metadata))
  }
  updateItems(ids: string[], update: (draft: Item[]) => void): Promise<void> {
    if (this.failNextItems) {
      this.failNextItems = false
      return Promise.reject(new Error("Токен временно недоступен"))
    }
    const draft = clone(this.items.filter(item => ids.includes(item.id)))
    update(draft)
    this.itemWrites.push(clone(draft))
    this.items = this.items.map(item => draft.find(next => next.id === item.id) ?? item)
    for (const client of this.clients)
      for (const callback of client.itemListeners) callback(clone(this.items))
    return Promise.resolve()
  }
  write(update: Metadata): Promise<void> {
    this.writes.push(clone(update))
    if (this.failNext) {
      this.failNext = false
      return Promise.reject(new Error("Сохранение отклонено сервером"))
    }
    // A server request belongs to the scene in which it was received.
    const scene = this.metadata
    const completion = deferred<void>()
    const apply = () => {
      Object.assign(scene, clone(update))
      if (this.metadata === scene) this.broadcast()
      completion.resolve()
    }
    if (this.holdWrites) this.heldWrites.push(apply)
    else apply()
    return completion.promise
  }
  flush(reverse = false) {
    const held = this.heldWrites.splice(0)
    for (const write of reverse ? held.reverse() : held) write()
  }
  changeScene(metadata: Metadata = {}) {
    for (const client of this.clients)
      for (const callback of client.readyListeners) callback(false)
    this.metadata = clone(metadata)
    for (const client of this.clients)
      for (const callback of client.readyListeners) callback(true)
  }
}

class Client implements CombatSDK {
  isAvailable = true
  isReady = true
  room = { id: "test-room" }
  metadataListeners = new Set<Callback<Metadata>>()
  readyListeners = new Set<Callback<boolean>>()
  itemListeners = new Set<Callback<Item[]>>()
  playerListeners = new Set<Callback<Player>>()
  partyListeners = new Set<Callback<Player[]>>()
  heldRead: ReturnType<typeof deferred<Metadata>> | null = null
  heldReady: ReturnType<typeof deferred<boolean>> | null = null
  constructor(
    readonly hub: SceneHub,
    readonly id: string,
    readonly role: "GM" | "PLAYER",
  ) {}
  onReady(callback: () => void) {
    callback()
  }
  get actor(): Player {
    return {
      id: this.id,
      connectionId: `connection-${this.id}`,
      name: this.id,
      role: this.role,
      color: "#ddaa33",
      syncView: false,
      metadata: {},
    }
  }
  player = {
    getId: async () => this.id,
    getConnectionId: async () => `connection-${this.id}`,
    getName: async () => this.id,
    getRole: async () => this.role,
    getColor: async () => "#ddaa33",
    onChange: (callback: Callback<Player>) => listen(this.playerListeners, callback),
  }
  party = {
    getPlayers: async () => this.hub.clients.map(client => client.actor),
    onChange: (callback: Callback<Player[]>) => listen(this.partyListeners, callback),
  }
  scene = {
    isReady: () => this.heldReady?.promise ?? Promise.resolve(true),
    onReadyChange: (callback: Callback<boolean>) => listen(this.readyListeners, callback),
    getMetadata: () =>
      this.heldRead?.promise ?? Promise.resolve(clone(this.hub.metadata)),
    setMetadata: (update: Metadata) => this.hub.write(update),
    onMetadataChange: (callback: Callback<Metadata>) =>
      listen(this.metadataListeners, callback),
    items: {
      getItems: async () => clone(this.hub.items),
      updateItems: (ids: string[], update: (draft: Item[]) => void) =>
        this.hub.updateItems(ids, update),
      onChange: (callback: Callback<Item[]>) => listen(this.itemListeners, callback),
    },
  }
}

const disposers: (() => void)[] = []
const makeStore = async (client: Client) => {
  let counter = 0
  const store = new CombatStore(client, {
    uuid: () => `${client.id}-${++counter}`,
    roll: (bonus, settings) => ({
      natural: 12,
      total: 12 + bonus,
      sides: settings.diceSides,
      mode: settings.rollMode,
    }),
  })
  disposers.push(store.start())
  await vi.waitFor(() => expect(store.getSnapshot().ready).toBe(true))
  return store
}
const waitReady = async (stores: CombatStore[]) => {
  await vi.waitFor(() =>
    stores.forEach(store => expect(store.getSnapshot().ready).toBe(true)),
  )
}
const addOp = (id: string, clock = 1): Operation => ({
  kind: "add",
  schema: 1,
  idempotencyId: `seed-${id}`,
  clock,
  actorId: "gm",
  combatant: {
    id,
    name: id,
    ownerId: "gm",
    initiative: 10,
    bonus: 0,
    hp: 20,
    maxHp: 20,
    ac: 10,
    faction: "npc",
  },
})
const journal = (...ops: Operation[]): Metadata =>
  Object.fromEntries(ops.map(op => [`${PREFIX}/op/${op.idempotencyId}`, op]))

afterEach(() => disposers.splice(0).forEach(dispose => dispose()))

describe("concurrent scene-backed CombatStore", () => {
  it("persists an unchanged first token card, mirrors its defaults and reloads without duplicate saves", async () => {
    const hub = new SceneHub()
    const gm = await makeStore(hub.client("gm", "GM"))
    expect(gm.getSnapshot().tokenProfiles.a).toBeUndefined()
    await gm.saveTokenProfile("a", {})
    expect(gm.getSnapshot().combatants).toEqual([])
    expect(gm.getSnapshot().tokenProfiles.a).toEqual({
      name: "a",
      hp: 10,
      maxHp: 10,
      ac: 10,
      bonus: 0,
      initiative: null,
      faction: "npc",
    })
    await vi.waitFor(() =>
      expect(hub.items[0].metadata[TOKEN_DATA_KEY]).toEqual({
        schema: 1,
        ...gm.getSnapshot().tokenProfiles.a,
      }),
    )
    expect(hub.writes).toHaveLength(1)
    expect(Object.values(hub.writes[0])[0]).toMatchObject({ kind: "token", patch: {} })
    const reloaded = await makeStore(hub.client("reload", "GM"))
    expect(reloaded.getSnapshot().tokenProfiles.a).toEqual(
      gm.getSnapshot().tokenProfiles.a,
    )
    await reloaded.saveTokenProfile("a", {})
    expect(hub.writes).toHaveLength(1)

    // A portable card already carried on a token also needs no empty journal edit.
    hub.metadata = {}
    const portable = await makeStore(hub.client("portable", "GM"))
    expect(portable.getSnapshot().tokenProfiles.a).toBeUndefined()
    await portable.saveTokenProfile("a", {})
    expect(hub.writes).toHaveLength(1)
  })

  it("only the GM can add tokens, even if a player owns the token", async () => {
    const hub = new SceneHub()
    hub.metadata = sharedRegister()
    hub.items[0].createdUserId = "player"
    const gm = await makeStore(hub.client("gm", "GM"))
    const player = await makeStore(hub.client("player"))
    expect(player.getSnapshot().settings.gmMode).toBe(true)
    const before = hub.writes.length
    await expect(player.addTokens([hub.items[0]])).rejects.toThrow()
    await expect(player.addTokens([hub.items[0], hub.items[1]])).rejects.toThrow()
    expect(hub.writes).toHaveLength(before)
    await gm.addTokens([hub.items[0], hub.items[1]])
    expect(player.getSnapshot().combatants).toHaveLength(2)
  })

  it("saves token cards before battle, inherits their initiative and keeps combat edits on the token", async () => {
    const hub = new SceneHub()
    const gm = await makeStore(hub.client("gm", "GM"))
    await gm.saveTokenProfile("a", {
      name: "Паладин",
      hp: 23,
      maxHp: 30,
      ac: 18,
      bonus: 4,
      initiative: 19,
      faction: "pc",
      rollMode: "advantage",
      lss: {
        characterId: "hero-1",
        url: "https://longstoryshort.app/characters/digital/hero-1/",
        sync: true,
      },
    })
    expect(gm.getSnapshot().combatants).toEqual([])
    await vi.waitFor(() =>
      expect(hub.items[0].metadata[TOKEN_DATA_KEY]).toMatchObject({
        schema: 1,
        name: "Паладин",
        hp: 23,
        initiative: 19,
      }),
    )
    const reloaded = await makeStore(hub.client("reload", "GM"))
    await reloaded.addTokens([token("a")])
    expect(reloaded.getSnapshot().combatants[0]).toMatchObject({
      name: "Паладин",
      hp: 23,
      maxHp: 30,
      initiative: 19,
      bonus: 4,
      rollMode: "advantage",
      lss: { characterId: "hero-1" },
    })
    await gm.dispatch({ kind: "hp", id: "token:a", delta: -7 })
    await gm.addTokens([token("a")], { initiative: "roll" })
    expect(gm.getSnapshot().combatants[0].hp).toBe(16)
    expect(gm.getSnapshot().combatants[0].initiative).toBe(19)
    await vi.waitFor(() =>
      expect(hub.items[0].metadata[TOKEN_DATA_KEY]).toMatchObject({ hp: 16 }),
    )
  })

  it("merges concurrent card fields, rolls with per-token mode, and restores a removed participant", async () => {
    const hub = new SceneHub()
    const [alice, bob] = await Promise.all([
      makeStore(hub.client("alice", "GM")),
      makeStore(hub.client("bob", "GM")),
    ])
    hub.holdWrites = true
    const edits = [
      alice.saveTokenProfile("a", { name: "Mage", ac: 16 }),
      bob.saveTokenProfile("a", { bonus: 5, rollMode: "disadvantage" }),
    ]
    hub.flush(true)
    await Promise.all(edits)
    expect(alice.getSnapshot().tokenProfiles.a).toMatchObject({
      name: "Mage",
      ac: 16,
      bonus: 5,
      rollMode: "disadvantage",
    })
    expect(bob.getSnapshot().tokenProfiles).toEqual(alice.getSnapshot().tokenProfiles)
    hub.holdWrites = false
    await alice.addTokens([token("a")], { initiative: "roll" })
    expect(alice.getSnapshot().combatants[0]).toMatchObject({
      initiative: 17,
      lastRoll: { mode: "disadvantage" },
    })
    await bob.dispatch({
      kind: "patch",
      id: "token:a",
      patch: { hp: 6, lss: null, rollMode: null },
    })
    await alice.roll("token:a")
    expect(alice.getSnapshot().combatants[0].lastRoll?.mode).toBe("normal")
    await bob.dispatch({ kind: "remove", id: "token:a" })
    await alice.addTokens([token("a")], { initiative: "empty" })
    expect(alice.getSnapshot().combatants[0]).toMatchObject({
      hp: 6,
      name: "Mage",
      ac: 16,
      initiative: null,
    })
  })

  it("repairs token metadata from the journal after a failed token update and reload", async () => {
    const hub = new SceneHub()
    const store = await makeStore(hub.client("gm", "GM"))
    hub.failNextItems = true
    await store.saveTokenProfile("a", { name: "Durable", hp: 8 })
    await vi.waitFor(() =>
      expect(store.getSnapshot().error).toContain("Данные сохранены в сцене"),
    )
    expect(store.getSnapshot().tokenProfiles.a).toMatchObject({ name: "Durable", hp: 8 })
    const reloaded = await makeStore(hub.client("new", "GM"))
    await vi.waitFor(() =>
      expect(hub.items[0].metadata[TOKEN_DATA_KEY]).toMatchObject({
        name: "Durable",
        hp: 8,
      }),
    )
    expect(reloaded.getSnapshot().tokenProfiles).toEqual(
      store.getSnapshot().tokenProfiles,
    )
  })

  it("merges 3 GMs adding tokens simultaneously and never writes a whole register", async () => {
    const hub = new SceneHub()
    hub.metadata = sharedRegister()
    const stores = await Promise.all(
      ["alice", "bob", "carol"].map(id => makeStore(hub.client(id, "GM"))),
    )
    expect(hub.writes).toHaveLength(0)
    hub.holdWrites = true
    const writes = stores.map((store, index) => store.addTokens([token("abc"[index])]))
    hub.flush(true)
    await Promise.all(writes)
    expect(stores[0].getSnapshot().combatants).toHaveLength(3)
    for (const store of stores)
      expect(store.getSnapshot().combatants).toEqual(stores[0].getSnapshot().combatants)
    expect(hub.writes).toHaveLength(3)
    for (const update of hub.writes) {
      expect(Object.keys(update)).toHaveLength(1)
      expect(Object.keys(update)[0]).toMatch(/^com\.toaldo27\.recombat\/op\//)
    }
    expect(hub.metadata).toEqual(Object.assign(sharedRegister(), ...hub.writes))
  })

  it("deduplicates the same token and retains independent edits and all HP deltas", async () => {
    const hub = new SceneHub()
    hub.metadata = sharedRegister()
    const stores = await Promise.all(
      ["alice", "bob", "carol"].map(id => makeStore(hub.client(id, "GM"))),
    )
    hub.holdWrites = true
    const adds = stores.map(store => store.addTokens([token("a")]))
    hub.flush(true)
    await Promise.all(adds)
    expect(stores[0].getSnapshot().combatants).toHaveLength(1)
    const id = "token:a"
    const edits = [
      stores[0].dispatch({ kind: "patch", id, patch: { name: "Fighter", ac: 17 } }),
      stores[1].dispatch({ kind: "patch", id, patch: { bonus: 4 } }),
      stores[2].dispatch({ kind: "hp", id, delta: -2 }),
      stores[0].dispatch({ kind: "hp", id, delta: -3 }),
    ]
    hub.flush(true)
    await Promise.all(edits)
    for (const store of stores)
      expect(store.getSnapshot().combatants[0]).toMatchObject({
        id,
        name: "Fighter",
        ac: 17,
        bonus: 4,
        hp: 5,
      })
    const restored = await makeStore(hub.client("reload"))
    expect(restored.getSnapshot().combatants).toEqual(stores[0].getSnapshot().combatants)
    expect(hub.writes).toHaveLength(7)
  })

  it("does not overwrite a metadata event with a delayed initial read", async () => {
    const hub = new SceneHub()
    const client = hub.client("late")
    const read = deferred<Metadata>()
    client.heldRead = read
    const store = new CombatStore(client)
    disposers.push(store.start())
    await vi.waitFor(() => expect(client.metadataListeners.size).toBe(1))
    hub.metadata = journal(addOp("early"), addOp("new", 2))
    hub.broadcast()
    read.resolve(journal(addOp("early")))
    await waitReady([store])
    expect(store.getSnapshot().combatants.map(c => c.id)).toEqual(["early", "new"])
    expect(hub.writes).toHaveLength(0)
  })

  it("ignores a stale ready check and stale metadata from the previous scene", async () => {
    const hub = new SceneHub()
    const client = hub.client("gm", "GM")
    const ready = deferred<boolean>()
    const oldRead = deferred<Metadata>()
    client.heldReady = ready
    client.heldRead = oldRead
    const store = new CombatStore(client)
    disposers.push(store.start())
    for (const callback of client.readyListeners) callback(true)
    await vi.waitFor(() => expect(client.metadataListeners.size).toBe(1))
    client.heldRead = null
    hub.changeScene(journal(addOp("new-scene")))
    ready.resolve(false)
    oldRead.resolve(journal(addOp("old-scene")))
    await waitReady([store])
    expect(store.getSnapshot().combatants.map(c => c.id)).toEqual(["new-scene"])
    expect(hub.writes).toHaveLength(0)
  })

  it("discards old optimistic operations after a scene change", async () => {
    const hub = new SceneHub()
    const store = await makeStore(hub.client("gm", "GM"))
    hub.holdWrites = true
    const oldScene = hub.metadata
    const pending = store.addManual("Old fighter")
    expect(store.getSnapshot().pending).toBe(1)
    hub.changeScene(journal(addOp("new-scene")))
    await waitReady([store])
    hub.flush()
    await pending
    expect(store.getSnapshot().combatants.map(c => c.id)).toEqual(["new-scene"])
    expect(store.getSnapshot().pending).toBe(0)
    expect(Object.keys(oldScene)).toHaveLength(1)
    expect(Object.keys(hub.metadata)).toHaveLength(1)
  })

  it("turns two simultaneous Next clicks into one transition and persists the round", async () => {
    const hub = new SceneHub()
    hub.metadata = journal(addOp("a"), addOp("b", 2))
    const stores = await Promise.all([
      makeStore(hub.client("alice", "GM")),
      makeStore(hub.client("bob", "GM")),
    ])
    await stores[0].startCombat()
    hub.holdWrites = true
    const nexts = stores.map(store => store.advance(1))
    hub.flush(true)
    await Promise.all(nexts)
    for (const store of stores)
      expect(store.getSnapshot().turn).toMatchObject({ combatantId: "b", round: 1 })
    hub.holdWrites = false
    await stores[1].advance(1)
    expect(stores[0].getSnapshot().turn).toMatchObject({ combatantId: "a", round: 2 })
    const reloaded = await makeStore(hub.client("reload", "GM"))
    expect(reloaded.getSnapshot().turn).toEqual(stores[0].getSnapshot().turn)
  })

  it("rolls back a failed save and surfaces a visible error", async () => {
    const hub = new SceneHub()
    const store = await makeStore(hub.client("alice", "GM"))
    hub.failNext = true
    await expect(store.addManual("Unsaved")).rejects.toThrow("отклонено")
    expect(store.getSnapshot().combatants).toHaveLength(0)
    expect(store.getSnapshot().pending).toBe(0)
    expect(store.getSnapshot().error).toContain("отклонено")
    expect(hub.metadata).toEqual({})
  })

  it("reserves visibility for the GM even for owners with shared editing rights", async () => {
    const hub = new SceneHub()
    hub.metadata = sharedRegister()
    hub.items[0].createdUserId = "player"
    const gm = await makeStore(hub.client("gm", "GM"))
    const player = await makeStore(hub.client("player"))
    await gm.addTokens([hub.items[0]])
    await gm.dispatch({ kind: "patch", id: "token:a", patch: { statsHidden: true } })
    const base = player.getSnapshot().tokenProfiles.a
    const writes = hub.writes.length
    const denied: Command[] = [
      { kind: "patch", id: "token:a", patch: { statsHidden: false } },
      { kind: "patch", id: "token:a", patch: { ownerId: "other" } },
      { kind: "token", tokenId: "a", base, patch: { statsHidden: false } },
      { kind: "token", tokenId: "b", base: { ...base, statsHidden: false }, patch: {} },
      {
        kind: "add",
        combatant: { ...base, id: "new", ownerId: "player", statsHidden: false },
      },
      { kind: "settings", patch: { showAc: true, showHp: true, hideNpcStats: false } },
    ]
    for (const command of denied) await expect(player.dispatch(command)).rejects.toThrow()
    await expect(player.saveTokenProfile("a", { statsHidden: false })).rejects.toThrow()
    expect(hub.writes).toHaveLength(writes)
    await player.dispatch({ kind: "hp", id: "token:a", delta: -2 })
    expect(gm.getSnapshot().tokenProfiles.a).toMatchObject({ statsHidden: true, hp: 8 })
  })

  it("blocks removal of own and foreign combatants for players after migrating a legacy scene", async () => {
    const hub = new SceneHub()
    hub.metadata = sharedRegister()
    hub.items[0].createdUserId = "player"
    hub.items.push(token("hidden", false))
    const gm = await makeStore(hub.client("gm", "GM"))
    const player = await makeStore(hub.client("player"))
    await gm.addTokens([hub.items[0], hub.items[1], hub.items[3]])
    expect(player.getSnapshot().settings.gmMode).toBe(true)
    await gm.dispatch({
      kind: "patch",
      id: "token:a",
      patch: { assignedOwnerId: "player" },
    })
    const writes = hub.writes.length
    const denied: Command[] = [
      { kind: "patch", id: "token:a", patch: { ac: 12 } },
      { kind: "remove", id: "token:a" },
      { kind: "remove", id: "token:b" },
      { kind: "removeMany", ids: ["token:a", "token:b"] },
      { kind: "hp", id: "token:hidden", delta: -1 },
      { kind: "settings", patch: { gmMode: false } },
      { kind: "resetInitiative" },
    ]
    for (const command of denied) await expect(player.dispatch(command)).rejects.toThrow()
    await expect(
      gm.dispatch({ kind: "settings", patch: { gmMode: false } }),
    ).rejects.toThrow()
    await expect(player.startCombat()).rejects.toThrow()
    expect(hub.writes).toHaveLength(writes)
    await player.dispatch({ kind: "hp", id: "token:b", delta: -2 })
    expect(gm.getSnapshot().combatants.find(c => c.id === "token:b")?.hp).toBe(8)
    await gm.dispatch({ kind: "remove", id: "token:a" })
    await gm.dispatch({ kind: "removeMany", ids: ["token:b", "token:hidden"] })
    expect(player.getSnapshot().combatants).toHaveLength(0)
  })

  it("shares estimates without changing HP or AC and removes them with the combatant", async () => {
    const hub = new SceneHub()
    const gm = await makeStore(hub.client("gm", "GM"))
    const alice = await makeStore(hub.client("alice"))
    const bob = await makeStore(hub.client("bob"))
    await gm.addTokens([hub.items[0]])
    const id = "token:a"
    await gm.dispatch({ kind: "patch", id, patch: { statsHidden: true } })
    const before = gm.getSnapshot().tokenProfiles.a
    const a: Command = { kind: "estimate", id, field: "hp", value: 27 }
    const b: Command = { kind: "estimate", id, field: "ac", value: 14 }
    await Promise.all([alice.dispatch(a), bob.dispatch(b)])
    expect(alice.getSnapshot().estimates?.[id]).toEqual({ hp: 27, ac: 14 })
    expect(bob.getSnapshot().estimates?.[id]).toEqual({ hp: 27, ac: 14 })
    expect(gm.getSnapshot().tokenProfiles.a).toEqual(before)
    await expect(gm.dispatch(a)).rejects.toThrow()
    await expect(alice.dispatch({ ...a, value: -1 })).rejects.toThrow()
    await gm.dispatch({ kind: "patch", id, patch: { statsHidden: false } })
    await expect(alice.dispatch(a)).rejects.toThrow()
    await gm.dispatch({ kind: "patch", id, patch: { statsHidden: true } })
    await alice.dispatch({ ...a, value: null })
    expect(bob.getSnapshot().estimates?.[id]).toEqual({ ac: 14 })
    await gm.dispatch({ kind: "remove", id })
    expect(bob.getSnapshot().estimates?.[id]).toBeUndefined()
  })

  it("derives unconsciousness at zero HP, removes only the automatic source when healed", async () => {
    const hub = new SceneHub()
    const gm = await makeStore(hub.client("gm", "GM"))
    const player = await makeStore(hub.client("player"))
    await gm.addTokens([hub.items[0]])
    const id = "token:a"
    await gm.dispatch({ kind: "patch", id, patch: { tempHp: 2 } })
    await player.dispatch({ kind: "hp", id, delta: -11 })
    expect(gm.getSnapshot().combatants[0]).toMatchObject({ hp: 1, tempHp: 0 })
    expect(
      gm.getSnapshot().combatants[0].conditions?.some(e => e.condition === "unconscious"),
    ).not.toBe(true)
    await player.dispatch({ kind: "hp", id, delta: -2 })
    const unconscious = gm
      .getSnapshot()
      .combatants[0].conditions?.find(e => e.condition === "unconscious")
    expect(unconscious?.id).toBe("auto:zero-hp-unconscious")
    await expect(gm.removeCondition({ id }, unconscious!.id)).rejects.toThrow()
    await gm.addCondition(
      { id },
      { condition: "unconscious", source: "Сон", duration: null, timing: "round" },
    )
    await player.dispatch({ kind: "hp", id, delta: 2 })
    const row = gm.getSnapshot().combatants[0]
    expect(row.hp).toBe(2)
    expect(row.conditions?.map(e => e.source)).toEqual(["Сон"])
  })

  it("cleans subscriptions on stop and does not initialize unavailable SDKs", async () => {
    const hub = new SceneHub()
    const client = hub.client("alice")
    const store = new CombatStore(client)
    const first = store.start()
    const second = store.start()
    await waitReady([store])
    first()
    expect(client.metadataListeners.size).toBe(1)
    second()
    second()
    expect(client.metadataListeners.size).toBe(0)
    expect(client.readyListeners.size).toBe(0)
    expect(store.getSnapshot().ready).toBe(false)
    client.isAvailable = false
    const stop = store.start()
    expect(store.getSnapshot().loading).toBe(false)
    expect(client.readyListeners.size).toBe(0)
    expect(hub.writes).toHaveLength(0)
    stop()
  })
})
