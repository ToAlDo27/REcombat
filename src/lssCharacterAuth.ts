export const LSS_CLIENT_ID = "recombat"
export const LSS_CLIENT_ORIGIN = "https://toaldo27.github.io"
export const LSS_CLIENT_DOMAIN = new URL(LSS_CLIENT_ORIGIN).hostname
export const LSS_REDIRECT_URI = `${LSS_CLIENT_ORIGIN}/REcombat/lss-callback.html`
export const LSS_SCOPES = ["room:read", "room:command"] as const

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, "-")
    .replace(/\//gu, "_")
    .replace(/=+$/u, "")

/** A display label only. OAuth and saved bindings always use the full Owlbear ID. */
export function lssRoomName(externalRoomId: string): string {
  const compact = externalRoomId.replace(/[^a-zA-Z0-9]/gu, "")
  const suffix = compact || base64url(new TextEncoder().encode(externalRoomId))
  return `Recombat-${suffix.slice(0, 6).toUpperCase()}`
}

/** Prepare one Authorization Code + PKCE request; the verifier stays private. */
export async function createLssAuthorizationRequest(options: {
  externalRoomId: string
  roomName?: string
  roomId?: string
}): Promise<{ url: string; state: string; verifier: string }> {
  const { externalRoomId, roomName, roomId } = options
  if (!externalRoomId.trim() || externalRoomId.length > 128)
    throw new Error("Не удалось определить комнату Owlbear.")
  if (roomName !== undefined && (!roomName.trim() || roomName.length > 128))
    throw new Error("Название комнаты LSS должно содержать от 1 до 128 символов.")
  if (roomId !== undefined && !/^[a-f\d]{24}$/iu.test(roomId))
    throw new Error("Некорректный ID комнаты LSS.")

  const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  const url = new URL("https://longstoryshort.app/oauth/authorize/")
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", LSS_CLIENT_ID)
  url.searchParams.set("redirect_uri", LSS_REDIRECT_URI)
  url.searchParams.set("scope", LSS_SCOPES.join(" "))
  url.searchParams.set("ext_room_id", externalRoomId)
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", base64url(new Uint8Array(digest)))
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("room_name", roomName ?? lssRoomName(externalRoomId))
  if (roomId) url.searchParams.set("room_id", roomId)
  return { url: url.href, state, verifier }
}
