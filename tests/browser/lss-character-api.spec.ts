import { expect, test } from "@playwright/test"
import type { Image } from "@owlbear-rodeo/sdk"
import { SharedScene, rows, type MockWindow } from "./room"

const characterId = "65400000000000000000ab01"
const profileKey = "com.toaldo27.recombat/token"
const token: Image = {
  id: "linked-goblin",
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
  createdUserId: "Игрок",
  lastModifiedUserId: "Игрок",
  lastModified: "2026-11-16T00:00:00.000Z",
  image: {
    width: 150,
    height: 150,
    mime: "image/png",
    url: "https://example.test/goblin.png",
  },
  grid: { dpi: 150, offset: { x: 0, y: 0 } },
}

test("binding a sheet survives reload; a simulated confirmed snapshot reaches both players and the token", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [token]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок")
  await Promise.all([
    gm.evaluate(async () => {
      await import("/src/background.ts")
    }),
    player.evaluate(async () => {
      await import("/src/background.ts")
    }),
  ])
  await gm.getByRole("button", { name: /Выбрать из сцены/ }).click()
  await gm.getByRole("button", { name: "Настроить токен Гоблин", exact: true }).click()
  const form = gm.getByRole("form", { name: "Карточка токена Гоблин" })
  await expect(
    form.getByText("Подключите комнату LSS в настройках боя.", { exact: false }),
  ).toBeVisible()
  await form.getByLabel("Персонаж LSS").fill("https://example.com/not-lss")
  await form.getByRole("button", { name: "Сохранить карточку" }).click()
  await expect(form.getByRole("alert")).toContainText("Укажите ссылку")
  await form
    .getByLabel("Персонаж LSS")
    .fill(`https://longstoryshort.app/characters/digital/${characterId}/`)
  await form.getByRole("button", { name: "Сохранить и добавить в бой" }).click()
  await expect(rows(gm)).toHaveCount(1)
  await expect(rows(player)).toHaveCount(1)
  await expect
    .poll(() => scene.items[0].metadata[profileKey])
    .toMatchObject({
      lss: { characterId, sync: true },
    })
  const version = "2026-12-11T12:00:00.000Z"
  const result = await gm.evaluate(
    async ({ characterId, version }) => {
      const { store } = await import("/src/store.ts")
      const { createCharacterSnapshotApplier } = await import("/src/lssCharacterSync.ts")
      const { LssCharacterClient } = await import("/src/lssCharacterClient.ts")
      const { initiativeFromCharacterReceipt } = await import("/src/lssCharacterApi.ts")
      const { applyLinkedInitiative } = await import("/src/lssIntegration.ts")
      const snapshot = {
        characterId,
        freshness: "current",
        serverVersion: version,
        snapshotVersion: version,
        snapshot: {
          characterId,
          name: "Гоблин",
          hp: { current: 18, max: 50, temp: 5 },
          ac: 17,
        },
      }
      const requestId = "initiative-test"
      const mockFetch: typeof fetch = async input => {
        if (String(input).endsWith("/events"))
          return new Response(`event: character\ndata: ${JSON.stringify(snapshot)}\n\n`, {
            headers: { "content-type": "text/event-stream" },
          })
        return new Response(
          JSON.stringify({
            requestId,
            characterId,
            phase: "rolled",
            roll: { record: { total: 19 } },
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        )
      }
      const client = new LssCharacterClient(
        "654000000000000000000001",
        async () => "test-token",
        mockFetch,
      )
      const applySnapshot = createCharacterSnapshotApplier(store)
      let count = 0
      await client.events(async event => {
        if (event.type === "character") count += await applySnapshot(event.data)
      }, new AbortController().signal)
      const receipt = await client.command(characterId, requestId, {
        type: "initiative.roll",
      })
      const initiative = initiativeFromCharacterReceipt(receipt, {
        characterId,
        requestId,
      })
      if (initiative !== null)
        await applyLinkedInitiative(store, characterId, initiative, `test:${requestId}`)
      return { count, initiative }
    },
    { characterId, version },
  )
  expect(result).toEqual({ count: 1, initiative: 19 })
  for (const page of [gm, player]) {
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("18")
    await expect(page.getByLabel("Максимум ХП Гоблин", { exact: true })).toHaveValue("50")
    await expect(page.getByLabel("КЗ Гоблин", { exact: true })).toHaveValue("17")
    await expect(page.getByLabel("Инициатива Гоблин", { exact: true })).toHaveValue("19")
    await expect
      .poll(() =>
        page.evaluate(() => JSON.stringify((window as MockWindow).__obrMock.local)),
      )
      .toContain("18/50")
  }
  await expect
    .poll(() => scene.items[0].metadata[profileKey])
    .toMatchObject({
      hp: 18,
      maxHp: 50,
      tempHp: 5,
      ac: 17,
    })
  await Promise.all([gm.reload(), player.reload()])
  for (const page of [gm, player])
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("18")
  expect(scene.errors).toEqual([])
})

test("the OAuth callback clears its URL and sends the one-time response only to its opener", async ({
  page,
  context,
}) => {
  await page.goto("/")
  const popupPromise = page.waitForEvent("popup")
  const messagePromise = page.evaluate(
    () =>
      new Promise(resolve => {
        window.addEventListener(
          "message",
          event => resolve({ origin: event.origin, data: event.data }),
          { once: true },
        )
        window.open("/lss-callback.html?code=test-code&state=test-state", "lss-test")
      }),
  )
  const popup = await popupPromise
  expect(await messagePromise).toEqual({
    origin: "http://127.0.0.1:4175",
    data: {
      type: "com.toaldo27.recombat/lss-oauth-callback",
      state: "test-state",
      code: "test-code",
    },
  })
  await expect(popup).toHaveURL("http://127.0.0.1:4175/lss-callback.html")
  const standalone = await context.newPage()
  await standalone.goto("/lss-callback.html?code=test-code&state=test-state")
  await expect(standalone.getByRole("status")).toContainText("Не удалось завершить")
  await expect(standalone).toHaveURL("http://127.0.0.1:4175/lss-callback.html")
})
