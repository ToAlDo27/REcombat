import { expect, test, type Page } from "@playwright/test"
import { SharedScene, rows, type MockWindow } from "./room"
import { installModalHost, modalFrame } from "./modal-host"
import { startLssMock, token } from "./lss-mock"
import type { Snapshot } from "../../src/types"

const first = "65400000000000000000ab01"
const second = "aaaaaaaaaaaaaaaaaaaaaaaa"
const roster = [first, second].map(characterId => ({ characterId, name: "Гоблин" }))
const snapshot = (characterId: string, hp: number, version = 1) => ({
  characterId,
  serverVersion: new Date(1700000000000 + version * 1000).toISOString(),
  snapshotVersion: new Date(1700000000000 + version * 1000).toISOString(),
  freshness: "current",
  snapshot: {
    characterId,
    name: "Гоблин",
    hp: { current: hp, max: 30, temp: 4 },
    ac: 17,
  },
  actions: ["health.damage", "initiative.roll"],
})
const read = (page: Page): Promise<Snapshot> =>
  page.evaluate(async () => (await import("/src/store.ts")).store.getSnapshot())
const participant = async (page: Page, id: string) =>
  (await read(page)).combatants.find(c => c.id === "lss:" + id)
const send = (page: Page, type: string, data: unknown) =>
  page.evaluate(
    ({ type, data }) => {
      const source = window as Window & {
        __sendLssEvent: (type: string, data: unknown) => void
      }
      source.__sendLssEvent(type, data)
    },
    { type, data },
  )
const open = async (page: Page, id: string) => {
  await page.evaluate(async id => {
    const win = window as Window & {
      __obrMock: { clickContextMenu: (id: string, tokens: string[]) => Promise<void> }
    }
    await win.__obrMock.clickContextMenu("com.toaldo27.recombat/token-lss", [id])
  }, id)
  return modalFrame(page, "lss")
}
const update = async (scene: SharedScene) => {
  await Promise.all(
    [...scene.clients].map(page =>
      page.evaluate(items => {
        const { __obrMock } = window as MockWindow
        __obrMock.receiveItems(items)
      }, scene.items),
    ),
  )
}

test("import a room, sync before placement and bind by ID through the token modal", async ({
  context,
}) => {
  test.setTimeout(60_000)
  const commands: string[] = []
  let latest = snapshot(first, 22)
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization,content-type,accept",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  }
  await context.route("https://api.longstoryshort.app/**", async route => {
    const req = route.request()
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
    if (req.method() === "GET" && req.url().endsWith(first))
      return route.fulfill({ headers, json: latest })
    if (req.method() === "GET" && req.url().endsWith(second))
      return route.fulfill({ headers, json: snapshot(second, 9) })
    if (req.method() === "POST" && req.url().endsWith(first + "/commands")) {
      const { requestId, action } = req.postDataJSON()
      commands.push(action.type)
      if (action.type === "health.damage") {
        expect(action.amount).toBe(6)
        latest = snapshot(first, 20, 2)
        latest.snapshot.hp.temp = 0
        return route.fulfill({
          headers,
          status: 201,
          json: {
            requestId,
            characterId: first,
            phase: "saved",
            serverVersion: latest.serverVersion,
          },
        })
      }
      return route.fulfill({
        headers,
        status: 201,
        json: {
          requestId,
          characterId: first,
          phase: "rolled",
          rollId: "import-roll",
          roll: { record: { total: 19 } },
        },
      })
    }
    return route.fulfill({ status: 404, headers })
  })
  const scene = new SharedScene()
  scene.items = [token, { ...token, id: "spare", name: "Страж" }]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок")
  await installModalHost(gm)
  await startLssMock(gm, "Мастер", snapshot(first, 22))
  await player.evaluate(async () => {
    await import("/src/background.ts")
  })
  await send(gm, "roster", { characters: roster })
  // The second sheet only answers a direct snapshot request after import.
  await gm.locator(".lss-connection summary").click()
  const button = gm.getByRole("button", { name: "Добавить всех в REcombat" })
  await expect(button).toBeEnabled()
  await gm.locator(".lss-connection").screenshot({ path: "test-results/lss-import.png" })
  await expect(player.locator(".lss-connection")).toHaveCount(0)
  await expect(rows(gm)).toHaveCount(0)
  await button.click()
  for (const page of [gm, player]) {
    await expect(rows(page)).toHaveCount(2)
    await expect
      .poll(() => participant(page, first))
      .toMatchObject({ hp: 22, maxHp: 30, tempHp: 4, ac: 17 })
    await expect.poll(() => participant(page, second)).toMatchObject({ hp: 9, ac: 17 })
    expect((await participant(page, first))?.tokenId).toBeUndefined()
  }
  await expect(
    gm.getByRole("button", { name: "Все персонажи в REcombat" }),
  ).toBeDisabled()
  await expect(player.getByRole("button", { name: /Из инвентаря/ })).toHaveCount(0)
  await send(gm, "roll", {
    id: "before-placement",
    characterId: first,
    roll: { record: { total: 23, meta: { kind: "initiative" }, visibility: "all" } },
  })
  const card = gm.getByTestId("combatant-lss:" + first)
  await expect(card.getByLabel("Инициатива Гоблин", { exact: true })).toHaveValue("23")
  await card.screenshot({ path: "test-results/lss-unplaced.png" })
  const hp = card.getByLabel("ХП Гоблин", { exact: true })
  await hp.fill("-6")
  await hp.press("Enter")
  await expect.poll(() => participant(player, first)).toMatchObject({ hp: 20, tempHp: 0 })
  await card.getByRole("button", { name: "Бросить инициативу Гоблин" }).click()
  await expect.poll(() => participant(player, first)).toMatchObject({ initiative: 19 })
  expect(commands).toEqual(["health.damage", "initiative.roll"])
  expect(
    await gm.evaluate(
      async input => (await import("/src/store.ts")).store.importLssCharacters(input),
      roster,
    ),
  ).toBe(0)
  const writes = scene.writes.length
  const modal = await open(gm, token.id)
  await expect(modal.getByRole("radio")).toHaveCount(2)
  expect(scene.writes.length).toBe(writes)
  await expect(modal.getByRole("button", { name: "Привязать токен" })).toBeDisabled()
  await modal.getByRole("searchbox").fill(first.slice(-6))
  await expect(modal.getByRole("radio")).toHaveCount(1)
  await modal.getByRole("radio").check()
  await modal.getByRole("searchbox").fill("")
  const frame = gm.locator("iframe[data-obr-modal]")
  await frame.screenshot({ path: "test-results/lss-binding.png" })
  await frame.evaluate(frame => frame.setAttribute("width", "320"))
  expect(
    await modal.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
  await modal.getByRole("button", { name: "Привязать токен" }).click()
  await expect(frame).toHaveCount(0)
  for (const page of [gm, player]) {
    await expect(rows(page)).toHaveCount(2)
    await expect
      .poll(() => participant(page, first))
      .toMatchObject({ tokenId: token.id, hp: 20, tempHp: 0, initiative: 19 })
    await expect
      .poll(async () => (await read(page)).tokenProfiles[token.id]?.lss?.characterId)
      .toBe(first)
  }
  await expect.poll(() => JSON.stringify(scene.items[0].metadata)).toContain(first)
  const busy = await open(gm, "spare")
  await expect(busy.getByRole("radio", { name: /00ab01/ })).toBeDisabled()
  await busy.getByRole("button", { name: "Отмена" }).click()
  await expect(frame).toHaveCount(0)
  const linked = await open(gm, token.id)
  await linked.getByRole("button", { name: "Отвязать токен" }).click()
  await expect(frame).toHaveCount(0)
  await expect
    .poll(async () => (await participant(player, first))?.tokenId)
    .toBeUndefined()
  await send(gm, "character", snapshot(first, 15, 3))
  await expect
    .poll(() => participant(player, first))
    .toMatchObject({ hp: 15, initiative: 19 })
  await expect.poll(() => JSON.stringify(scene.items[0].metadata)).not.toContain(first)
  expect(JSON.stringify(scene.metadata)).not.toContain("mock-access")
  expect(scene.errors).toEqual([])
  scene.assertAtomicWrites()
})

test("inventory choice is local and only a unique new GM placement is bound", async ({
  context,
}) => {
  const scene = new SharedScene()
  const gm = await scene.page(context, "Мастер", "GM")
  await startLssMock(gm, "Мастер", snapshot(first, 22))
  await send(gm, "roster", { characters: roster })
  await send(gm, "character", snapshot(second, 9))
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("button", { name: "Добавить всех в REcombat" }).click()
  await expect(rows(gm)).toHaveCount(2)
  await gm.evaluate(async image => {
    const mock = (await import("/tests/browser/mock-obr.ts")).default
    Object.assign(mock, {
      assets: {
        downloadImages: async (multiple: boolean, filter: unknown, type: string) => {
          if (multiple !== false || filter !== undefined || type !== "CHARACTER")
            throw new Error("picker arguments")
          return [{ type, name: "Лесной гоблин", image }]
        },
      },
    })
  }, token.image)
  const card = gm.getByTestId("combatant-lss:" + first)
  await card.getByRole("button", { name: /Из инвентаря/ }).click()
  await expect(card).toContainText("Перетащите на карту «Лесной гоблин»")
  await card.screenshot({ path: "test-results/lss-inventory.png" })
  await gm
    .getByTestId("combatant-lss:" + second)
    .getByRole("button", { name: /Из инвентаря/ })
    .click()
  await expect(rows(gm).getByRole("alert")).toContainText("уже выбрано")
  expect(scene.items).toHaveLength(0)
  expect(JSON.stringify(scene.metadata)).not.toContain("Лесной гоблин")
  expect(await gm.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    token.image.url,
  )
  scene.items = [{ ...token, id: "player-copy", createdUserId: "Игрок" }]
  await update(scene)
  scene.items.push({ ...token, id: "gm-copy" })
  await update(scene)
  await expect
    .poll(() =>
      gm.evaluate(() =>
        (
          window as MockWindow & { __obrMock: { notifications: string[] } }
        ).__obrMock.notifications.join(" "),
      ),
    )
    .toContain("одинаковых")
  expect((await participant(gm, first))?.tokenId).toBeUndefined()
  scene.items = [token]
  await update(scene)
  await expect
    .poll(() => participant(gm, first))
    .toMatchObject({ tokenId: token.id, hp: 22 })
  await expect.poll(() => JSON.stringify(scene.items[0].metadata)).toContain(first)
  await expect(rows(gm)).toHaveCount(2)
  await card.getByRole("button", { name: /Забыть изображение/ }).click()
  await expect(card.getByRole("button", { name: /Забыть изображение/ })).toHaveCount(0)
  scene.items = []
  await update(scene)
  await send(gm, "character", snapshot(first, 10, 2))
  await expect.poll(() => participant(gm, first)).toMatchObject({ hp: 10 })
  await expect(card.getByRole("button", { name: /Из инвентаря/ })).toBeVisible()
  expect(scene.errors).toEqual([])
})

test("the GM can bind one sheet from the live roster with the main tracker closed", async ({
  context,
}) => {
  const scene = new SharedScene()
  scene.items = [token]
  const gm = await scene.page(context, "Мастер", "GM", "/background.html")
  await installModalHost(gm)
  await expect.poll(async () => (await read(gm)).ready).toBe(true)
  await startLssMock(gm, "Мастер", snapshot(first, 22))
  await expect.poll(() => gm.evaluate(() => "__sendLssEvent" in window)).toBe(true)
  await send(gm, "roster", { characters: roster })
  await expect(gm.locator("#root")).toHaveCount(0)
  const modal = await open(gm, token.id)
  await expect(modal.getByRole("radio")).toHaveCount(2)
  expect(scene.writes).toHaveLength(0)
  await modal.getByRole("radio", { name: /00ab01/ }).check()
  await modal.getByRole("button", { name: "Привязать токен" }).click()
  await expect(gm.locator("iframe[data-obr-modal]")).toHaveCount(0)
  await expect
    .poll(() => participant(gm, first))
    .toMatchObject({ tokenId: token.id, hp: 22, ac: 17 })
  expect((await read(gm)).combatants).toHaveLength(1)
  expect(scene.errors).toEqual([])
})
