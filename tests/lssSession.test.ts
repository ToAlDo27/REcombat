import { describe, expect, it, vi } from "vitest"
import { LssSessionVault, parseLssCallback } from "../src/lssSession"

const roomId = "654000000000000000000001"
const token = (suffix: string) => ({
  access_token: `access-${suffix}`,
  refresh_token: `refresh-${suffix}`,
  token_type: "Bearer",
  expires_in: 900,
  room_id: roomId,
  room_code: "ABC123",
  scope: "room:read room:command",
})
const response = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } })

function memoryStorage() {
  const entries = new Map<string, string>()
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value)
    },
    removeItem: (key: string) => {
      entries.delete(key)
    },
  }
}

function serialLock() {
  let queue: Promise<unknown> = Promise.resolve()
  return <T>(_name: string, callback: () => Promise<T>): Promise<T> => {
    const result = queue.then(callback)
    queue = result.catch(() => undefined)
    return result
  }
}

describe("LSS authorization", () => {
  it("accepts only the popup and OAuth state that initiated authorization", () => {
    const popup = {} as Window
    const expected = { popup, state: "correct", origin: "https://toaldo27.github.io" }
    const event = {
      origin: expected.origin,
      source: popup,
      data: {
        type: "com.toaldo27.recombat/lss-oauth-callback",
        state: "correct",
        code: "code",
      },
    }
    expect(parseLssCallback(event, expected)).toEqual({ code: "code" })
    expect(
      parseLssCallback({ ...event, origin: "https://evil.example" }, expected),
    ).toBeNull()
    expect(parseLssCallback({ ...event, source: {} as Window }, expected)).toBeNull()
    expect(
      parseLssCallback({ ...event, data: { ...event.data, state: "wrong" } }, expected),
    ).toBeNull()
    expect(
      parseLssCallback({ ...event, data: { ...event.data, error: "denied" } }, expected),
    ).toBeNull()
  })

  it("stores the session for one GM and room and exchanges without exposing credentials in a URL", async () => {
    const storage = memoryStorage()
    const fetcher = vi.fn(async () => response(token("one")))
    const vault = new LssSessionVault(
      "owlbear-room",
      "gm",
      storage,
      fetcher,
      serialLock(),
      () => 1_000,
    )
    const saved = await vault.exchange({
      code: "once",
      verifier: "secret",
    })
    expect(saved).toMatchObject({ roomId, roomCode: "ABC123", expiresAt: 901_000 })
    expect(await vault.accessToken()).toBe("access-one")
    expect(new LssSessionVault("another-room", "gm", storage).read()).toBeNull()
    expect(new LssSessionVault("owlbear-room", "another-gm", storage).read()).toBeNull()
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.longstoryshort.app/oauth/token")
    expect(init.credentials).toBe("omit")
    expect(JSON.parse(String(init.body))).toMatchObject({
      grant_type: "authorization_code",
      client_id: "recombat",
      code: "once",
      code_verifier: "secret",
    })
  })

  it("serializes concurrent refreshes and preserves the room code", async () => {
    let time = 0
    const storage = memoryStorage()
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(token("one")))
      .mockResolvedValueOnce(response({ ...token("two"), room_code: undefined }))
    const lock = serialLock()
    const first = new LssSessionVault("room", "gm", storage, fetcher, lock, () => time)
    const second = new LssSessionVault("room", "gm", storage, fetcher, lock, () => time)
    await first.exchange({ code: "once", verifier: "secret" })
    time = 880_000
    expect(await Promise.all([first.accessToken(), second.accessToken()])).toEqual([
      "access-two",
      "access-two",
    ])
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body))).toMatchObject({
      client_id: "recombat",
      grant_type: "refresh_token",
    })
    expect(first.read()).toMatchObject({
      roomCode: "ABC123",
      refreshToken: "refresh-two",
    })
    expect(first.read()).not.toHaveProperty("refreshId")
  })

  it("retries a lost refresh with the original refresh ID instead of rotating twice", async () => {
    let time = 0
    const storage = memoryStorage()
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(token("one")))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(response(token("two")))
    const vault = new LssSessionVault(
      "room",
      "gm",
      storage,
      fetcher,
      serialLock(),
      () => time,
    )
    await vault.exchange({ code: "once", verifier: "secret" })
    time = 880_000
    await expect(vault.accessToken()).rejects.toThrow("Нет доступа")
    const savedRefreshId = vault.read()?.refreshId
    expect(savedRefreshId).toBeTruthy()
    expect(await vault.accessToken()).toBe("access-two")
    const failed = JSON.parse(String(fetcher.mock.calls[1][1].body))
    const repeated = JSON.parse(String(fetcher.mock.calls[2][1].body))
    expect(failed).toEqual(repeated)
    expect(repeated.refresh_id).toBe(savedRefreshId)
  })

  it("honors Retry-After across refresh attempts and preserves the same refresh ID", async () => {
    let time = 0
    const storage = memoryStorage()
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(token("one")))
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": "10" } }),
      )
      .mockResolvedValueOnce(response(token("two")))
    const vault = new LssSessionVault(
      "room",
      "gm",
      storage,
      fetcher,
      serialLock(),
      () => time,
    )
    await vault.exchange({ code: "once", verifier: "secret" })
    time = 880_000
    await expect(vault.accessToken()).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 10_000,
    })
    await expect(vault.accessToken()).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 10_000,
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
    time += 10_000
    expect(await vault.accessToken()).toBe("access-two")
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body))).toEqual(
      JSON.parse(String(fetcher.mock.calls[2][1].body)),
    )
    expect(vault.read()).not.toHaveProperty("refreshRetryAt")
  })

  it("does not reuse a rejected but unexpired access token while a refresh is rate-limited", async () => {
    let time = 0
    const storage = memoryStorage()
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(token("one")))
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": "5" } }),
      )
      .mockResolvedValueOnce(response(token("two")))
    const vault = new LssSessionVault(
      "room",
      "gm",
      storage,
      fetcher,
      serialLock(),
      () => time,
    )
    await vault.exchange({ code: "once", verifier: "secret" })
    time = 1_000
    await expect(vault.accessToken("access-one")).rejects.toMatchObject({ status: 429 })
    await expect(vault.accessToken()).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 5_000,
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
    time += 5_000
    expect(await vault.accessToken()).toBe("access-two")
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body))).toEqual(
      JSON.parse(String(fetcher.mock.calls[2][1].body)),
    )
  })

  it("does not resurrect a session disconnected during refresh", async () => {
    let time = 0
    const storage = memoryStorage()
    let finish!: (value: Response) => void
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(token("one")))
      .mockImplementationOnce(
        () =>
          new Promise<Response>(resolve => {
            finish = resolve
          }),
      )
    const vault = new LssSessionVault(
      "room",
      "gm",
      storage,
      fetcher,
      serialLock(),
      () => time,
    )
    await vault.exchange({ code: "once", verifier: "secret" })
    time = 880_000
    const pending = vault.accessToken()
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"))
    vault.clear()
    finish(response(token("two")))
    await expect(pending).rejects.toThrow("изменилось")
    expect(vault.read()).toBeNull()
  })

  it("keeps the original connection on a mismatched reconnect and ignores another client", async () => {
    const storage = memoryStorage()
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(token("one")))
      .mockResolvedValueOnce(
        response({ ...token("other"), room_id: "654000000000000000000002" }),
      )
    const vault = new LssSessionVault("room", "gm", storage, fetcher, serialLock())
    const original = await vault.exchange({ code: "once", verifier: "secret" })
    await expect(
      vault.exchange({ code: "again", verifier: "new", roomId }),
    ).rejects.toThrow("другую комнату")
    expect(vault.read()).toEqual(original)
    storage.setItem(vault.key, JSON.stringify({ ...original, clientId: "other-app" }))
    expect(vault.read()).toBeNull()
    await expect(vault.accessToken()).rejects.toThrow("Подключите")
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
