import type { Page } from "@playwright/test"
import type { Image } from "@owlbear-rodeo/sdk"

export const token: Image = {
  id: "lss-goblin",
  type: "IMAGE",
  name: "Гоблин",
  layer: "CHARACTER",
  position: { x: 300, y: 300 },
  rotation: 0,
  scale: { x: 1, y: 1 },
  zIndex: 1,
  visible: true,
  locked: false,
  metadata: {},
  createdUserId: "Мастер",
  lastModifiedUserId: "Мастер",
  lastModified: "2026-11-16T00:00:00.000Z",
  image: {
    width: 150,
    height: 150,
    mime: "image/png",
    url: "https://example.test/goblin.png",
  },
  grid: { dpi: 150, offset: { x: 0, y: 0 } },
}

export const startLssMock = async (
  page: Page,
  gmId: string,
  initialSnapshot: unknown,
  resume = false,
) =>
  page.evaluate(
    async ({ apiRoomId, initialSnapshot, gmId, resume }) => {
      const nativeFetch = window.fetch.bind(window)
      window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith("/events")) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              let closed = false
              const send = (type: string, data: unknown) =>
                controller.enqueue(
                  new TextEncoder().encode(
                    `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`,
                  ),
                )
              Object.assign(window, {
                __sendLssEvent: send,
                __closeLssStream: () => {
                  if (!closed) {
                    closed = true
                    controller.close()
                  }
                },
              })
              send("character", initialSnapshot)
              init?.signal?.addEventListener(
                "abort",
                () => {
                  if (!closed) {
                    closed = true
                    controller.error(new DOMException("Aborted", "AbortError"))
                  }
                },
                { once: true },
              )
            },
          })
          return Promise.resolve(
            new Response(stream, { headers: { "content-type": "text/event-stream" } }),
          )
        }
        return nativeFetch(input, init)
      }) as typeof fetch
      const { LssSessionVault } = await import("/src/lssSession.ts")
      const vault = new LssSessionVault("mock-room", gmId)
      if (!resume)
        localStorage.setItem(
          vault.key,
          JSON.stringify({
            schema: 1,
            clientId: "recombat",
            externalRoomId: "mock-room",
            gmId,
            roomId: apiRoomId,
            roomCode: "ABC123",
            accessToken: "mock-access",
            refreshToken: "mock-refresh",
            expiresAt: Date.now() + 600_000,
          }),
        )
      window.dispatchEvent(new Event("storage"))
      await import("/src/background.ts")
    },
    { apiRoomId: "654000000000000000000001", initialSnapshot, gmId, resume },
  )
