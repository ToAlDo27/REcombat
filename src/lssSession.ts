import { LSS_CLIENT_ID, LSS_REDIRECT_URI, LSS_SCOPES } from "./lssCharacterAuth"
import { LssApiError, lssRetryAfter } from "./lssCharacterClient"

const TOKEN_URL = "https://api.longstoryshort.app/oauth/token"
const STORAGE_PREFIX = "com.toaldo27.recombat/lss-session/v1/"
const REFRESH_MARGIN_MS = 30_000
const ID = /^[a-f\d]{24}$/iu
const REFRESH_ID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const nonempty = (value: unknown, max = 4096): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= max &&
  !/[\r\n]/u.test(value)

export interface LssSession {
  schema: 1
  clientId: typeof LSS_CLIENT_ID
  externalRoomId: string
  gmId: string
  roomId: string
  roomCode?: string
  accessToken: string
  refreshToken: string
  expiresAt: number
  /** Persisted before a refresh, so a lost response can be retried safely. */
  refreshId?: string
  refreshRetryAt?: number
}

export type LssSessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">
type Lock = <T>(name: string, operation: () => Promise<T>) => Promise<T>

function browserStorage(): LssSessionStorage {
  try {
    return window.localStorage
  } catch {
    return {
      getItem: () => null,
      setItem: () => {
        throw new Error("Хранилище недоступно")
      },
      removeItem: () => undefined,
    }
  }
}

export function lssSessionKey(externalRoomId: string, gmId: string): string {
  return (
    STORAGE_PREFIX + encodeURIComponent(externalRoomId) + "/" + encodeURIComponent(gmId)
  )
}

function parseSession(value: unknown): LssSession | null {
  if (
    !object(value) ||
    value.schema !== 1 ||
    value.clientId !== LSS_CLIENT_ID ||
    !nonempty(value.externalRoomId, 128) ||
    !nonempty(value.gmId, 250) ||
    typeof value.roomId !== "string" ||
    !ID.test(value.roomId) ||
    !nonempty(value.accessToken) ||
    !nonempty(value.refreshToken) ||
    typeof value.expiresAt !== "number" ||
    !Number.isFinite(value.expiresAt) ||
    (value.roomCode !== undefined && !nonempty(value.roomCode, 100)) ||
    (value.refreshId !== undefined &&
      (typeof value.refreshId !== "string" || !REFRESH_ID.test(value.refreshId))) ||
    (value.refreshRetryAt !== undefined &&
      (typeof value.refreshRetryAt !== "number" ||
        !Number.isFinite(value.refreshRetryAt)))
  )
    return null
  return value as unknown as LssSession
}

function tokenResult(value: unknown) {
  const scopes =
    object(value) && typeof value.scope === "string" ? value.scope.split(/\s+/u) : []
  if (
    !object(value) ||
    value.token_type !== "Bearer" ||
    !nonempty(value.access_token) ||
    !nonempty(value.refresh_token) ||
    typeof value.room_id !== "string" ||
    !ID.test(value.room_id) ||
    typeof value.expires_in !== "number" ||
    !Number.isInteger(value.expires_in) ||
    value.expires_in < 1 ||
    value.expires_in > 900 ||
    typeof value.scope !== "string" ||
    !LSS_SCOPES.every(scope => scopes.includes(scope)) ||
    (value.room_code !== undefined && !nonempty(value.room_code, 100))
  )
    throw new Error("LSS вернул некорректный ответ авторизации или недостаточно прав.")
  return {
    accessToken: value.access_token,
    refreshToken: value.refresh_token,
    roomId: value.room_id,
    expiresIn: value.expires_in,
    ...(typeof value.room_code === "string" ? { roomCode: value.room_code } : {}),
  }
}

/** An OAuth callback is valid only from the actual popup, on our exact origin, with our state. */
export function parseLssCallback(
  event: Pick<MessageEvent, "origin" | "source" | "data">,
  expected: { origin: string; popup: Window; state: string },
): { code: string } | { error: string } | null {
  if (
    expected.origin === "null" ||
    event.origin !== expected.origin ||
    event.source !== expected.popup ||
    !object(event.data) ||
    event.data.type !== "com.toaldo27.recombat/lss-oauth-callback" ||
    event.data.state !== expected.state
  )
    return null
  const { code, error } = event.data
  if (nonempty(code, 2048) && error === undefined) return { code }
  if (nonempty(error, 256) && code === undefined) return { error }
  return null
}

async function tokenRequest(fetcher: typeof fetch, body: Record<string, string>) {
  let response: Response
  try {
    response = await fetcher(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error("Нет доступа к LSS. Проверьте соединение и разрешение CORS.")
  }
  if (response.status === 429)
    throw new LssApiError(429, lssRetryAfter(response.headers.get("Retry-After")))
  if (!response.ok) throw new Error(`LSS отклонил авторизацию (HTTP ${response.status}).`)
  return tokenResult(await response.json())
}

const browserLock: Lock = async (name, operation) => {
  if (!navigator.locks)
    throw new Error("Этот браузер не поддерживает безопасное обновление LSS.")
  return navigator.locks.request(name, operation)
}

/** Secrets stay in this browser's storage and are never placed in Owlbear metadata. */
export class LssSessionVault {
  readonly key: string
  constructor(
    private readonly externalRoomId: string,
    private readonly gmId: string,
    private readonly storage: LssSessionStorage = browserStorage(),
    private readonly fetcher: typeof fetch = fetch,
    private readonly lock: Lock = browserLock,
    private readonly now: () => number = Date.now,
  ) {
    this.key = lssSessionKey(externalRoomId, gmId)
  }

  read(): LssSession | null {
    try {
      const raw = this.storage.getItem(this.key)
      if (!raw) return null
      const session = parseSession(JSON.parse(raw))
      return session?.externalRoomId === this.externalRoomId && session.gmId === this.gmId
        ? session
        : null
    } catch {
      return null
    }
  }

  clear(): void {
    this.storage.removeItem(this.key)
  }

  private save(session: LssSession): void {
    try {
      this.storage.setItem(this.key, JSON.stringify(session))
    } catch {
      throw new Error(
        "Браузер заблокировал хранение доступа LSS. Разрешите хранилище для REcombat.",
      )
    }
  }

  async exchange(options: {
    code: string
    verifier: string
    roomId?: string
  }): Promise<LssSession> {
    if (!nonempty(options.code, 2048) || !nonempty(options.verifier, 128))
      throw new Error("Не удалось подтвердить авторизацию LSS.")
    const token = await tokenRequest(this.fetcher, {
      grant_type: "authorization_code",
      client_id: LSS_CLIENT_ID,
      redirect_uri: LSS_REDIRECT_URI,
      code: options.code,
      code_verifier: options.verifier,
    })
    if (options.roomId && options.roomId.toLowerCase() !== token.roomId.toLowerCase())
      throw new Error("LSS вернул другую комнату. Проверьте подключение.")
    const session: LssSession = {
      schema: 1,
      clientId: LSS_CLIENT_ID,
      externalRoomId: this.externalRoomId,
      gmId: this.gmId,
      roomId: token.roomId,
      ...(token.roomCode ? { roomCode: token.roomCode } : {}),
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      expiresAt: this.now() + token.expiresIn * 1000,
    }
    this.save(session)
    return session
  }

  async accessToken(forceIfToken?: string): Promise<string> {
    return this.lock(`${this.key}/refresh`, async () => {
      let session = this.read()
      if (!session) throw new Error("Подключите комнату LSS заново.")
      if (
        !session.refreshId &&
        session.expiresAt > this.now() + REFRESH_MARGIN_MS &&
        (!forceIfToken || forceIfToken !== session.accessToken)
      )
        return session.accessToken
      if (!session.refreshId) {
        session = { ...session, refreshId: crypto.randomUUID() }
        this.save(session)
      }
      if (session.refreshRetryAt && session.refreshRetryAt > this.now())
        throw new LssApiError(429, session.refreshRetryAt - this.now())
      let token: Awaited<ReturnType<typeof tokenRequest>>
      try {
        token = await tokenRequest(this.fetcher, {
          grant_type: "refresh_token",
          client_id: LSS_CLIENT_ID,
          refresh_token: session.refreshToken,
          refresh_id: session.refreshId!,
        })
      } catch (error) {
        if (error instanceof LssApiError && error.status === 429) {
          const current = this.read()
          if (
            current &&
            current.refreshId === session.refreshId &&
            current.refreshToken === session.refreshToken
          )
            this.save({
              ...current,
              refreshRetryAt: this.now() + (error.retryAfterMs ?? 15_000),
            })
        }
        throw error
      }
      if (token.roomId.toLowerCase() !== session.roomId.toLowerCase())
        throw new Error("LSS вернул другую комнату. Подключите LSS заново.")
      // Do not resurrect a session the GM disconnected while the request was in flight.
      const current = this.read()
      if (
        !current ||
        current.refreshId !== session.refreshId ||
        current.refreshToken !== session.refreshToken
      )
        throw new Error("Подключение LSS изменилось. Повторите действие.")
      const next: LssSession = {
        ...current,
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        expiresAt: this.now() + token.expiresIn * 1000,
      }
      delete next.refreshId
      delete next.refreshRetryAt
      this.save(next)
      return next.accessToken
    })
  }
}
