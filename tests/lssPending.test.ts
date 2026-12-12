// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest"
import { LssPendingJournal, type LssPendingCommand } from "../src/lssPending"

const room = "654000000000000000000001"
const entry: LssPendingCommand = {
  requestId: "damage-1",
  characterId: "65400000000000000000ab01",
  tokenId: "owlbear-token",
  kind: "health",
  action: "health.damage",
  amount: 8,
  sentAt: 1797000000000,
}
const lock = async <T>(_name: string, operation: () => Promise<T>) => operation()

beforeEach(() => localStorage.clear())

describe("LSS pending command journal", () => {
  it("persists only receipt coordinates across instances and removes confirmed actions", async () => {
    const journal = new LssPendingJournal("test-session", room, localStorage, lock)
    await journal.add(entry)
    const reopened = new LssPendingJournal("test-session", room, localStorage, lock)
    expect(reopened.read()).toEqual([entry])
    expect(JSON.stringify(localStorage)).not.toContain("accessToken")
    await reopened.remove(entry.requestId)
    expect(journal.read()).toEqual([])
  })

  it("blocks another health action for the same character while its outcome is uncertain", async () => {
    const journal = new LssPendingJournal("test-session", room, localStorage, lock)
    await journal.add(entry)
    await expect(journal.add({ ...entry, requestId: "damage-2" })).rejects.toThrow(
      "ещё не подтверждено",
    )
    await journal.add({
      requestId: "initiative-1",
      characterId: entry.characterId,
      tokenId: entry.tokenId,
      sentAt: entry.sentAt,
      kind: "initiative",
      action: "initiative.roll",
    })
    expect(journal.read()).toHaveLength(2)
  })

  it("serializes competing writes from two frames and keeps only one uncertain health action", async () => {
    let tail: Promise<unknown> = Promise.resolve()
    const serial = <T>(_name: string, operation: () => Promise<T>): Promise<T> => {
      const current = tail.then(operation)
      tail = current.catch(() => undefined)
      return current
    }
    const first = new LssPendingJournal("test-session", room, localStorage, serial)
    const second = new LssPendingJournal("test-session", room, localStorage, serial)
    const results = await Promise.allSettled([
      first.add(entry),
      second.add({ ...entry, requestId: "damage-2" }),
    ])
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1)
    expect(first.read()).toHaveLength(1)
  })

  it("does not overwrite damaged receipt data or send when storage is unavailable", async () => {
    const storage = {
      getItem: () => "not json",
      setItem: () => {
        throw new Error("blocked")
      },
    }
    const journal = new LssPendingJournal("test-session", room, storage, lock)
    await expect(journal.add(entry)).rejects.toThrow("Проверьте листы")
    const blocked = new LssPendingJournal(
      "test-session",
      room,
      { ...storage, getItem: () => null },
      lock,
    )
    await expect(blocked.add(entry)).rejects.toThrow("Команда не отправлена")
  })
})
