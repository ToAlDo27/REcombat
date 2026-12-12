// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { CombatStore } from "../src/store"
import { LssSessionVault } from "../src/lssSession"
import { LSS_LOCAL_CONTROL } from "../src/lssProtocol"
import { startLssCharacterService } from "../src/lssCharacterService"
import { LssPendingJournal } from "../src/lssPending"

const obr = vi.hoisted(() => ({
  handlers: new Map<string, (event: { connectionId: string; data: unknown }) => void>(),
  send: vi.fn(async () => {}),
  notify: vi.fn(async () => "notification"),
}))
vi.mock("@owlbear-rodeo/sdk", () => ({
  default: {
    room: { id: "owlbear-room" },
    broadcast: {
      sendMessage: obr.send,
      onMessage: (
        channel: string,
        handler: (event: { connectionId: string; data: unknown }) => void,
      ) => {
        obr.handlers.set(channel, handler)
        return () => obr.handlers.delete(channel)
      },
    },
    notification: { show: obr.notify },
  },
}))

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  obr.send.mockClear()
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (_name: string, operation: () => Promise<unknown>) => operation(),
    },
  })
})
afterEach(() => {
  vi.useRealTimers()
  obr.handlers.clear()
  Reflect.deleteProperty(navigator, "locks")
})

it("reconnects a silent event stream and warns the GM that rolls may have been missed", async () => {
  const vault = new LssSessionVault("owlbear-room", "gm")
  localStorage.setItem(
    vault.key,
    JSON.stringify({
      schema: 1,
      clientId: "recombat",
      externalRoomId: "owlbear-room",
      gmId: "gm",
      roomId: "654000000000000000000001",
      roomCode: "ABC123",
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: Date.now() + 600_000,
    }),
  )
  const journal = new LssPendingJournal(vault.key, "654000000000000000000001")
  await journal.add({
    requestId: "unconfirmed",
    characterId: "65400000000000000000ab01",
    tokenId: "one",
    kind: "health",
    action: "health.damage",
    amount: 2,
    sentAt: Date.now(),
  })
  const store = {
    getSnapshot: () => ({
      ready: true,
      loading: false,
      sceneKey: "scene",
      items: [],
      combatants: [],
      party: [],
      actor: { id: "gm", connectionId: "gm-connection", role: "GM" },
      settings: {},
    }),
    subscribe: () => () => {},
  } as unknown as CombatStore
  let receiptReads = 0
  let closeStream = () => {}
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("/commands/")) {
      receiptReads++
      return new Response(null, { status: 404 })
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false
        closeStream = () => { if (!closed) { closed = true; controller.close() } }
        controller.enqueue(new TextEncoder().encode("event: heartbeat\ndata: {}\n\n"))
        init?.signal?.addEventListener(
          "abort",
          () => { if (!closed) { closed = true; controller.error(new DOMException("Aborted", "AbortError")) } },
          { once: true },
        )
      },
    })
    return new Response(stream, { headers: { "content-type": "text/event-stream" } })
  }) as typeof fetch
  const stop = startLssCharacterService(store, {
    fetcher,
    leader: async (_name, _signal, run) => run(),
  })
  await vi.advanceTimersByTimeAsync(0)
  const statuses = () =>
    obr.send.mock.calls
      .filter(([channel]) => channel === LSS_LOCAL_CONTROL)
      .map(([, data]) => data as { state?: string; rollGap?: boolean })
  expect(statuses().some(status => status.state === "connected" && !status.rollGap)).toBe(
    true,
  )
  expect(receiptReads).toBe(1)
  closeStream()
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(3_000)
  expect(receiptReads).toBe(2)
  obr.handlers.get(LSS_LOCAL_CONTROL)!({
    connectionId: "gm-connection",
    data: { type: "ack-roll-gap" },
  })
  await vi.advanceTimersByTimeAsync(75_000)
  expect(statuses().some(status => status.state === "offline" && status.rollGap)).toBe(
    true,
  )
  await vi.advanceTimersByTimeAsync(3_000)
  expect(statuses().at(-1)).toMatchObject({ state: "connected", rollGap: true })
  obr.handlers.get(LSS_LOCAL_CONTROL)!({
    connectionId: "gm-connection",
    data: { type: "ack-roll-gap" },
  })
  expect(statuses().at(-1)).toMatchObject({ state: "connected", rollGap: false })
  stop()
})
