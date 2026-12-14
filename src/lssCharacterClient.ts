import type { LssRequestedAction } from "./lssProtocol"
import { validConditionAction } from "./lssConditions"

export type LssCommand = LssRequestedAction

export type LssStreamEvent = {
  type: "roster" | "character" | "command" | "roll" | "heartbeat"
  data: unknown
}

export class LssApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly retryAfterMs?: number,
  ) {
    super(`LSS отклонил запрос (HTTP ${status}).`)
    this.name = "LssApiError"
  }
}

/** LSS returns Retry-After in seconds; tolerate a valid HTTP date as well. */
export function lssRetryAfter(value: string | null, now = Date.now()): number {
  if (!value) return 15_000
  if (/^\d+$/u.test(value.trim()))
    return Math.min(Number.MAX_SAFE_INTEGER - now, Number(value.trim()) * 1000)
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - now) : 15_000
}

const validId = (id: string) => /^[a-f\d]{24}$/iu.test(id)
const validRequestId = (id: string) => /^[a-z\d_-]{1,128}$/iu.test(id)
const knownEvents = new Set(["roster", "character", "command", "roll", "heartbeat"])

/** Fixed API origin; credentials are supplied by the owning session, never in URLs. */
export class LssCharacterClient {
  constructor(
    private readonly roomId: string,
    private readonly getAccessToken: (rejectedToken?: string) => Promise<string>,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    if (!validId(roomId)) throw new Error("Некорректный ID комнаты LSS.")
  }

  private roomPath(path: string) {
    return `https://api.longstoryshort.app/character-api/v1/rooms/${this.roomId}${path}`
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    let token = await this.getAccessToken()
    let response: Response
    for (let attempt = 0; ; attempt++) {
      if (!token || /[\r\n]/u.test(token)) throw new Error("Нет доступа к комнате LSS.")
      const headers = new Headers(init.headers)
      headers.set("Authorization", `Bearer ${token}`)
      response = await this.fetcher.call(globalThis, this.roomPath(path), {
        ...init,
        headers,
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      })
      if (response.status !== 401 || attempt > 0) break
      if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError")
      const renewed = await this.getAccessToken(token)
      if (renewed === token) break
      token = renewed
    }
    if (!response.ok)
      throw new LssApiError(
        response.status,
        response.status === 429
          ? lssRetryAfter(response.headers.get("Retry-After"))
          : undefined,
      )
    return response
  }

  async listCharacters(signal?: AbortSignal): Promise<unknown> {
    return (await this.request("/characters", { signal })).json()
  }

  async character(id: string, signal?: AbortSignal): Promise<unknown> {
    if (!validId(id)) throw new Error("Некорректный ID персонажа LSS.")
    return (await this.request(`/characters/${id}`, { signal })).json()
  }

  async command(
    id: string,
    requestId: string,
    action: LssCommand,
    signal?: AbortSignal,
  ): Promise<unknown> {
    this.validateCommand(id, requestId, action)
    const response = await this.request(`/characters/${id}/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId, action }),
      signal,
    })
    return response.json()
  }

  async commandReceipt(
    id: string,
    requestId: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!validId(id) || !validRequestId(requestId))
      throw new Error("Некорректный идентификатор команды LSS.")
    return (
      await this.request(`/characters/${id}/commands/${requestId}`, { signal })
    ).json()
  }

  private validateCommand(id: string, requestId: string, action: LssCommand) {
    if (!validId(id) || !validRequestId(requestId))
      throw new Error("Некорректный идентификатор команды LSS.")
    if (action.type === "initiative.roll") {
      if (
        action.intent &&
        !["normal", "advantage", "disadvantage"].includes(action.intent)
      )
        throw new Error("Некорректный способ броска инициативы.")
    } else if (!("amount" in action)) {
      if (!validConditionAction(action))
        throw new Error("Некорректная команда состояния LSS.")
    } else if (
      !["health.damage", "health.heal", "hp.temp.set"].includes(action.type) ||
      !Number.isSafeInteger(action.amount) ||
      action.amount < (action.type === "hp.temp.set" ? 0 : 1)
    )
      throw new Error("Некорректное действие с ХП.")
  }

  /** One authenticated stream. Reconnect and token refresh belong to the owning session. */
  async events(
    onEvent: (event: LssStreamEvent) => void | Promise<void>,
    signal: AbortSignal,
  ) {
    const response = await this.request("/events", {
      headers: { Accept: "text/event-stream" },
      signal,
    })
    if (
      !response.body ||
      !response.headers.get("content-type")?.includes("text/event-stream")
    )
      throw new Error("LSS не открыл поток событий.")
    await readEventStream(response.body, onEvent)
  }
}

/** Parse SSE incrementally, including UTF-8 characters and line endings split across chunks. */
async function readEventStream(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: LssStreamEvent) => void | Promise<void>,
) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let eventType = "message"
  let data: string[] = []
  let dataLength = 0
  const reset = () => {
    eventType = "message"
    data = []
    dataLength = 0
  }
  const line = async (value: string) => {
    if (!value) {
      if (data.length && knownEvents.has(eventType)) {
        let payload: unknown
        try {
          payload = JSON.parse(data.join("\n"))
        } catch {
          throw new Error("LSS прислал некорректное событие.")
        }
        await onEvent({ type: eventType as LssStreamEvent["type"], data: payload })
      }
      reset()
    } else if (!value.startsWith(":")) {
      const colon = value.indexOf(":")
      const field = colon < 0 ? value : value.slice(0, colon)
      let content = colon < 0 ? "" : value.slice(colon + 1)
      if (content.startsWith(" ")) content = content.slice(1)
      if (field === "event") eventType = content
      if (field === "data") {
        dataLength += content.length
        if (dataLength > 1_000_000) throw new Error("Событие LSS слишком велико.")
        data.push(content)
      }
    }
  }
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      if (buffer.length > 1_000_000) throw new Error("Строка события LSS слишком велика.")
      for (;;) {
        const index = buffer.search(/[\r\n]/u)
        if (index < 0 || (!done && index === buffer.length - 1 && buffer[index] === "\r"))
          break
        const width = buffer[index] === "\r" && buffer[index + 1] === "\n" ? 2 : 1
        const current = buffer.slice(0, index)
        buffer = buffer.slice(index + width)
        await line(current)
      }
      if (done) break
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
