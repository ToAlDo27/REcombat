import { describe, expect, it, vi } from "vitest"
import { createLssAuthorizationRequest, LSS_REDIRECT_URI } from "../src/lssCharacterAuth"
import {
  initiativeFromCharacterReceipt,
  parseCharacterInitiativeEvent,
  parseCharacterSnapshot,
  parseLssRoster,
} from "../src/lssCharacterApi"
import { LssApiError, LssCharacterClient } from "../src/lssCharacterClient"

const characterId = "65400000000000000000ab01"
const version = "2026-12-09T12:00:00.000Z"
const snapshot = () => ({
  characterId,
  freshness: "current",
  serverVersion: version,
  snapshotVersion: version,
  snapshot: {
    characterId,
    name: "Гоблин",
    hp: { current: 18, max: 50, temp: 5 },
    ac: 17,
    initiative: 3,
  },
})

describe("LSS Character API snapshots", () => {
  it("validates roster IDs, distinguishes namesakes and never uses names as identifiers", () => {
    expect(
      parseLssRoster({
        characters: [
          { characterId, name: "Гоблин" },
          { characterId: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "Гоблин" },
        ],
      }),
    ).toEqual([
      { characterId, name: "Гоблин" },
      { characterId: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "Гоблин" },
    ])
    expect(
      parseLssRoster({ characters: [{ characterId: "bad", name: "Гоблин" }] }),
    ).toBeNull()
    expect(
      parseLssRoster({
        characters: [
          { characterId, name: "A" },
          { characterId, name: "B" },
        ],
      }),
    ).toBeNull()
  })
  it("maps current health and AC without treating the sheet's initiative field as a roll", () => {
    expect(parseCharacterSnapshot(snapshot())).toEqual({
      status: "current",
      characterId,
      version: Date.parse(version),
      initiativeBonus: 3,
      patch: { hp: 18, maxHp: 50, tempHp: 5, ac: 17 },
    })
  })

  it("keeps optional values unchanged when the sheet did not publish them", () => {
    const data = snapshot()
    const withoutOptional = {
      ...data,
      snapshot: { characterId, hp: { current: 4, max: 20 } },
    }
    expect(parseCharacterSnapshot(withoutOptional)).toMatchObject({
      status: "current",
      patch: { hp: 4, maxHp: 20 },
      unavailable: ["tempHp", "ac"],
    })
    const parsed = parseCharacterSnapshot(withoutOptional)
    if (parsed.status !== "current") throw new Error("Expected a current snapshot")
    expect(parsed.patch).not.toHaveProperty("tempHp")
    expect(parsed.patch).not.toHaveProperty("ac")
  })

  it("rejects stale, mismatched and unsupported snapshots without clamping their data", () => {
    const data = snapshot()
    expect(parseCharacterSnapshot({ ...data, freshness: "stale" })).toEqual({
      status: "stale",
    })
    expect(parseCharacterSnapshot({ ...data, freshness: "missing" })).toEqual({
      status: "missing",
    })
    for (const bad of [
      { ...data, snapshotVersion: "2026-01-01T00:00:00.000Z" },
      {
        ...data,
        snapshot: { ...data.snapshot, characterId: "aaaaaaaaaaaaaaaaaaaaaaaa" },
      },
    ])
      expect(parseCharacterSnapshot(bad)).toEqual({ status: "invalid" })
  })

  it("keeps independent valid fields while marking unsupported or missing values", () => {
    const data = snapshot()
    expect(
      parseCharacterSnapshot({ ...data, snapshot: { ...data.snapshot, ac: 41 } }),
    ).toMatchObject({
      status: "current",
      patch: { hp: 18, maxHp: 50, tempHp: 5 },
      unavailable: ["ac"],
    })
    expect(
      parseCharacterSnapshot({
        ...data,
        snapshot: { ...data.snapshot, hp: { current: 1, max: 1_000_001, temp: 5 } },
      }),
    ).toMatchObject({
      status: "current",
      patch: { ac: 17, tempHp: 5 },
      unavailable: ["hp"],
    })
    expect(
      parseCharacterSnapshot({
        ...data,
        snapshot: { ...data.snapshot, hp: { current: 60, max: 50, temp: -1 } },
      }),
    ).toMatchObject({
      status: "current",
      patch: { ac: 17 },
      unavailable: ["hp", "tempHp"],
    })
  })

  it("accepts initiative only for the matching command and character", () => {
    const expected = { requestId: "our-roll", characterId }
    const receipt = {
      ...expected,
      phase: "rolled",
      roll: { record: { total: 19 } },
    }
    expect(initiativeFromCharacterReceipt(receipt, expected)).toBe(19)
    expect(
      initiativeFromCharacterReceipt({ ...receipt, requestId: "other" }, expected),
    ).toBeNull()
    expect(
      initiativeFromCharacterReceipt({ ...receipt, phase: "queued" }, expected),
    ).toBeNull()
    expect(
      initiativeFromCharacterReceipt(
        { ...receipt, roll: { record: { total: 19.5 } } },
        expected,
      ),
    ).toBeNull()
  })

  it("recognizes explicitly marked open initiative, but ignores attacks and hidden rolls", () => {
    const event = {
      id: "roll-1",
      characterId,
      roll: { record: { total: 17, meta: { kind: "initiative" }, visibility: "all" } },
    }
    expect(parseCharacterInitiativeEvent(event)).toEqual({
      id: "roll-1",
      characterId,
      total: 17,
    })
    expect(
      parseCharacterInitiativeEvent({
        ...event,
        roll: { record: { total: 17, meta: { kind: "attack", title: "Инициатива" } } },
      }),
    ).toBeNull()
    expect(
      parseCharacterInitiativeEvent({
        ...event,
        roll: { record: { total: 17, meta: { kind: "initiative" }, visibility: "gm" } },
      }),
    ).toBeNull()
    expect(
      parseCharacterInitiativeEvent({
        ...event,
        roll: { record: { total: 17, formula: "1d20+2", meta: {} } },
      }),
    ).toBeNull()
  })
})

describe("LSS OAuth registration", () => {
  it("uses a stable short display name while keeping room identities distinct", async () => {
    const saved = "654000000000000000000001"
    const externalRoomId = "a18cd2" + "0".repeat(58)
    const other = "a18cd2" + "1".repeat(58)
    for (const options of [
      { externalRoomId },
      { externalRoomId, roomId: saved },
      { externalRoomId: other },
    ]) {
      const { url } = await createLssAuthorizationRequest(options)
      const params = new URL(url).searchParams
      expect(params.getAll("room_name")).toEqual(["Recombat-A18CD2"])
      expect(params.get("ext_room_id")).toBe(options.externalRoomId)
      expect(params.get("room_id")).toBe(options.roomId ?? null)
    }
  })

  it("generates PKCE and room-scoped authorization without exposing its verifier", async () => {
    const request = await createLssAuthorizationRequest({
      externalRoomId: "owlbear-room-id",
      roomName: "Наш стол",
    })
    const url = new URL(request.url)
    expect(url.origin).toBe("https://longstoryshort.app")
    expect(url.searchParams.get("client_id")).toBe("recombat")
    expect(url.searchParams.get("redirect_uri")).toBe(LSS_REDIRECT_URI)
    expect(url.searchParams.get("scope")).toBe("room:read room:command")
    expect(url.searchParams.get("ext_room_id")).toBe("owlbear-room-id")
    expect(url.searchParams.get("room_name")).toBe("Наш стол")
    expect(url.searchParams.get("state")).toBe(request.state)
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(url.searchParams.has("code_verifier")).toBe(false)
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(request.verifier)),
    )
    const expected = btoa(String.fromCharCode(...digest))
      .replace(/\+/gu, "-")
      .replace(/\//gu, "_")
      .replace(/=+$/u, "")
    expect(url.searchParams.get("code_challenge")).toBe(expected)
    const next = await createLssAuthorizationRequest({
      externalRoomId: "owlbear-room-id",
    })
    expect(next.state).not.toBe(request.state)
    expect(next.verifier).not.toBe(request.verifier)
  })
})

describe("LSS Character API transport", () => {
  const roomId = "654000000000000000000001"

  it("sends damage with its original request ID and never puts credentials in the URL", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ requestId: "damage-1", phase: "queued" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
    )
    const client = new LssCharacterClient(roomId, async () => "test-token", fetcher)
    expect(
      await client.command(characterId, "damage-1", { type: "health.damage", amount: 8 }),
    ).toMatchObject({ phase: "queued" })
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(
      `https://api.longstoryshort.app/character-api/v1/rooms/${roomId}/characters/${characterId}/commands`,
    )
    expect(url).not.toContain("test-token")
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer test-token")
    expect(options.credentials).toBe("omit")
    expect(JSON.parse(String(options.body))).toEqual({
      requestId: "damage-1",
      action: { type: "health.damage", amount: 8 },
    })
    await expect(
      client.command(characterId, "damage-2", { type: "health.damage", amount: -1 }),
    ).rejects.toThrow("Некорректное действие")
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("does not retry a rejected write with a new request ID", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 503 }))
    const client = new LssCharacterClient(roomId, async () => "test-token", fetcher)
    await expect(
      client.command(characterId, "same-request", { type: "health.damage", amount: 8 }),
    ).rejects.toBeInstanceOf(LssApiError)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("retries a definite 401 once after refreshing, with the original command ID and body", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ phase: "saved" }), {
          headers: { "content-type": "application/json" },
        }),
      )
    const access = vi.fn(async (rejected?: string) =>
      rejected ? "new-token" : "old-token",
    )
    const client = new LssCharacterClient(roomId, access, fetcher)
    await client.command(characterId, "damage-same-id", {
      type: "health.damage",
      amount: 8,
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(access).toHaveBeenNthCalledWith(2, "old-token")
    expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body)
    expect(new Headers(fetcher.mock.calls[1][1].headers).get("Authorization")).toBe(
      "Bearer new-token",
    )
  })

  it("decodes fragmented event streams in order, including split UTF-8 and CRLF", async () => {
    const raw =
      ': comment\r\nevent: character\r\ndata: {"name":"Гоблин"}\r\n\r\n' +
      'event: roll\ndata: {"id":"roll-1"}\n\n' +
      'event: unsupported\ndata: {"ignored":true}\n\n'
    const bytes = new TextEncoder().encode(raw)
    const chunks: Uint8Array[] = []
    for (let index = 0; index < bytes.length; index += 3)
      chunks.push(bytes.slice(index, index + 3))
    const fetcher = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              for (const chunk of chunks) controller.enqueue(chunk)
              controller.close()
            },
          }),
          { headers: { "content-type": "text/event-stream; charset=utf-8" } },
        ),
    )
    const client = new LssCharacterClient(roomId, async () => "test-token", fetcher)
    const received: unknown[] = []
    await client.events(event => {
      received.push(event)
    }, new AbortController().signal)
    expect(received).toEqual([
      { type: "character", data: { name: "Гоблин" } },
      { type: "roll", data: { id: "roll-1" } },
    ])
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toMatch(/\/events$/u)
    expect(new Headers(options.headers).get("Accept")).toBe("text/event-stream")
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer test-token")
  })
})
