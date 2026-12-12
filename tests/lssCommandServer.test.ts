// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LssApiError, type LssCharacterClient } from "../src/lssCharacterClient"
import { LssPendingJournal, type LssPendingCommand } from "../src/lssPending"
import { startLssCommandServer } from "../src/lssCommandServer"
import type { CombatStore } from "../src/store"

const broadcast = vi.hoisted(() => ({ onMessage: vi.fn(), sendMessage: vi.fn() }))
vi.mock("@owlbear-rodeo/sdk", () => ({ default: { broadcast } }))

const characterId = "65400000000000000000ab01"
const room = "654000000000000000000001"
const entry: LssPendingCommand = {
  requestId: "previous-damage",
  characterId,
  tokenId: "one",
  kind: "health",
  action: "health.damage",
  amount: 8,
  sentAt: 1797000000000,
}
const lock = async <T>(_name: string, operation: () => Promise<T>) => operation()

function fixture(snapshot: unknown = { ready: true, loading: false }) {
  const journal = new LssPendingJournal("test-session", room, localStorage, lock)
  const getReceipt = vi.fn()
  const getCharacter = vi.fn()
  const postCommand = vi.fn()
  const client = {
    commandReceipt: getReceipt,
    character: getCharacter,
    command: postCommand,
  } as unknown as LssCharacterClient
  const store = {
    getSnapshot: () => snapshot,
  } as unknown as CombatStore
  const applySnapshot = vi.fn(async () => 1)
  const report = vi.fn()
  const server = startLssCommandServer({
    store,
    client: () => client,
    known: () => true,
    approved: () => true,
    applySnapshot,
    journal: () => journal,
    report,
  })
  return { journal, getReceipt, getCharacter, postCommand, applySnapshot, report, server }
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  broadcast.onMessage.mockReturnValue(() => {})
  broadcast.sendMessage.mockResolvedValue(undefined)
})

describe("LSS command recovery", () => {
  it("refuses remote damage when the linked sheet reports HP unavailable", () => {
    const f = fixture({
      ready: true,
      loading: false,
      actor: { id: "gm-user", role: "GM", connectionId: "gm" },
      party: [],
      items: [{ id: "one", type: "IMAGE", layer: "CHARACTER", visible: true }],
      combatants: [],
      tokenProfiles: {
        one: {
          lss: {
            provider: "character-api",
            sync: true,
            characterId,
            unavailable: ["hp"],
          },
        },
      },
      settings: {},
    })
    const receive = broadcast.onMessage.mock.calls[0][1]
    receive({
      connectionId: "gm",
      data: {
        type: "request",
        target: "gm",
        requestId: "remote-damage",
        tokenId: "one",
        action: { type: "health.damage", amount: 5 },
      },
    })
    expect(broadcast.sendMessage).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        status: "error",
        message: expect.stringContaining("ХП"),
      }),
      expect.any(Object),
    )
    expect(f.postCommand).not.toHaveBeenCalled()
    expect(f.journal.read()).toEqual([])
    f.server.stop()
  })

  it("reconciles an accepted old action from its receipt without posting it again", async () => {
    const f = fixture()
    await f.journal.add(entry)
    const version = "2026-12-11T12:00:00.000Z"
    f.getReceipt.mockResolvedValue({
      requestId: entry.requestId,
      characterId,
      phase: "saved",
      serverVersion: version,
    })
    f.getCharacter.mockResolvedValue({
      characterId,
      freshness: "current",
      serverVersion: version,
      snapshotVersion: version,
      snapshot: { characterId, hp: { current: 12, max: 30, temp: 0 }, ac: 16 },
    })
    await f.server.reconcile()
    expect(f.postCommand).not.toHaveBeenCalled()
    expect(f.applySnapshot).toHaveBeenCalledOnce()
    expect(f.journal.read()).toEqual([])
    f.server.stop()
  })

  it("keeps a confirmed action pending until the current snapshot covers its saved version", async () => {
    const f = fixture()
    await f.journal.add(entry)
    const older = "2026-12-11T12:00:00.000Z"
    const newer = "2026-12-11T12:00:02.000Z"
    f.getReceipt.mockResolvedValue({
      requestId: entry.requestId,
      characterId,
      phase: "saved",
      serverVersion: newer,
    })
    const snapshot = (version: string) => ({
      characterId,
      freshness: "current",
      serverVersion: version,
      snapshotVersion: version,
      snapshot: { characterId, hp: { current: 12, max: 30, temp: 0 }, ac: 16 },
    })
    f.getCharacter
      .mockResolvedValueOnce(snapshot(older))
      .mockResolvedValueOnce(snapshot(newer))
    await f.server.reconcile()
    expect(f.journal.read()).toHaveLength(1)
    expect(f.applySnapshot).not.toHaveBeenCalled()
    await f.server.reconcile()
    expect(f.journal.read()).toEqual([])
    expect(f.applySnapshot).toHaveBeenCalledOnce()
    expect(f.postCommand).not.toHaveBeenCalled()
    f.server.stop()
  })

  it("keeps a missing receipt unresolved and prevents acknowledging an executing command", async () => {
    const f = fixture()
    await f.journal.add(entry)
    f.getReceipt.mockRejectedValueOnce(new LssApiError(404))
    await f.server.reconcile()
    expect(f.journal.read()).toHaveLength(1)
    f.getReceipt.mockResolvedValueOnce({
      requestId: entry.requestId,
      characterId,
      phase: "claimed",
    })
    await expect(f.server.acknowledge(entry.requestId)).rejects.toThrow("ещё выполняется")
    expect(f.journal.read()).toHaveLength(1)
    f.getReceipt.mockRejectedValueOnce(new LssApiError(404))
    await f.server.acknowledge(entry.requestId)
    expect(f.journal.read()).toEqual([])
    expect(f.postCommand).not.toHaveBeenCalled()
    f.server.stop()
  })

  it("reports a recovered rejection without applying or resending the action", async () => {
    const f = fixture()
    await f.journal.add(entry)
    f.getReceipt.mockResolvedValue({
      requestId: entry.requestId,
      characterId,
      phase: "rejected",
    })
    await f.server.reconcile()
    expect(f.journal.read()).toEqual([])
    expect(f.report).toHaveBeenCalledWith(expect.stringContaining("отклонил"))
    expect(f.postCommand).not.toHaveBeenCalled()
    f.server.stop()
  })
})
