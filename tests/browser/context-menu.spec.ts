import { expect, test, type Page } from "@playwright/test"
import type { ContextMenuItem, Image, Metadata } from "@owlbear-rodeo/sdk"
import type { Snapshot } from "../../src/types"
import { SharedScene, type MockWindow } from "./room"
import { installModalHost, modalFrame } from "./modal-host"

const PREFIX = "com.toaldo27.recombat"
const PROFILE_KEY = `${PREFIX}/token`
const CONDITIONS_KEY = `${PREFIX}/conditions`
const MENU = {
  add: `${PREFIX}/add-token`,
  data: `${PREFIX}/token-data`,
  conditions: `${PREFIX}/token-conditions`,
  sheet: `${PREFIX}/token-sheet`,
  lss: `${PREFIX}/token-lss`,
}
const MODAL_ID = `${PREFIX}/token-window`
const TOKEN_ID = "страж & лучник / 42"
const LSS_ORIGIN = "https://longstoryshort.app"
const CHARACTER_URL = `${LSS_ORIGIN}/characters/digital/menu-hero/`

type MenuWindow = MockWindow & {
  __obrMock: {
    contextMenus: ContextMenuItem[]
    modalOpens: Modal[]
    modalCloses: string[]
    roomMetadata: Metadata
    roomWrites: Metadata[]
    receiveRoomMetadata(metadata: Metadata): void
    clickContextMenu(id: string, itemIds: string[]): Promise<void>
  }
}

const token: Image = {
  id: TOKEN_ID,
  type: "IMAGE",
  name: "Страж",
  layer: "CHARACTER",
  position: { x: 300, y: 300 },
  rotation: 0,
  scale: { x: 1, y: 1 },
  zIndex: 1,
  visible: true,
  locked: false,
  metadata: {
    [PROFILE_KEY]: {
      schema: 1,
      name: "Страж",
      hp: 18,
      maxHp: 25,
      ac: 14,
      bonus: 3,
      initiative: 17,
      faction: "pc",
      lss: { characterId: "menu-hero", url: CHARACTER_URL, sync: true },
    },
  },
  createdUserId: "Мастер",
  lastModifiedUserId: "Мастер",
  lastModified: "2026-11-16T00:00:00.000Z",
  image: {
    width: 150,
    height: 150,
    mime: "image/png",
    url: "https://example.test/guard.png",
  },
  grid: { dpi: 150, offset: { x: 0, y: 0 } },
}

const snapshot = (page: Page): Promise<Snapshot> =>
  page.evaluate(async () => {
    const source = "/src/store.ts"
    const { store } = await import(source)
    return store.getSnapshot()
  })

const clickMenu = (page: Page, id: string, itemIds = [TOKEN_ID]) =>
  page.evaluate(
    ({ id, itemIds }) => (window as MenuWindow).__obrMock.clickContextMenu(id, itemIds),
    { id, itemIds },
  )

async function background(scene: SharedScene, page: Page) {
  // This is a host-adapter contract harness. Owlbear's native right-click UI is
  // outside the extension iframe and is deliberately not imitated here.
  await expect
    .poll(async () =>
      page.evaluate(() =>
        (window as MenuWindow).__obrMock.contextMenus.map(menu => menu.id),
      ),
    )
    .toEqual(Object.values(MENU))
  await expect.poll(async () => (await snapshot(page)).ready).toBe(true)
  await expect(page.locator("#root")).toHaveCount(0)
  await expect(page.getByRole("textbox", { name: "Имя участника" })).toHaveCount(0)
  expect(scene.errors).toEqual([])
}

test("a token's condition menu works while the main panel is closed", async ({
  context,
}) => {
  const scene = new SharedScene()
  scene.items = [structuredClone(token)]
  const master = await scene.page(context, "Мастер", "GM", "/background.html")
  await background(scene, master)
  await installModalHost(master)
  await master.setViewportSize({ width: 1100, height: 980 })
  const writesBeforeOpen = scene.writes.length
  await clickMenu(master, MENU.conditions)
  const modal = await modalFrame(master, "conditions")
  const panel = modal.getByRole("region", { name: "Состояния Страж" })
  await expect(panel).toBeVisible()
  expect(scene.writes.length).toBe(writesBeforeOpen)
  await modal.getByText("Обозначения на токенах").click()
  await expect(modal.locator(".condition-legend-icon svg")).toHaveCount(16)
  await modal.getByText("Обозначения на токенах").click()
  await modal
    .getByRole("region", { name: "Выбор состояния" })
    .getByRole("button", { name: "Проклят" })
    .click()
  await master
    .locator('iframe[data-obr-modal$="/conditions-window"]')
    .screenshot({ path: "test-results/conditions-desktop.png" })
  await master.setViewportSize({ width: 400, height: 980 })
  expect(
    await modal.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
  await master
    .locator('iframe[data-obr-modal$="/conditions-window"]')
    .screenshot({ path: "test-results/conditions-narrow.png" })
  await panel.getByLabel("Источник состояния Страж").fill("Кольцо")
  await panel.getByRole("button", { name: "Добавить состояние" }).click()
  await expect
    .poll(
      () =>
        (scene.items[0].metadata[CONDITIONS_KEY] as { effects?: unknown[] })?.effects
          ?.length,
    )
    .toBe(1)
  await expect
    .poll(async () =>
      (await master.evaluate(() => (window as MockWindow).__obrMock.local)).some(
        item => item.name === "REcombat · condition-cursed",
      ),
    )
    .toBe(true)
  await modal
    .getByRole("region", { name: "Выбор состояния" })
    .getByRole("button", { name: "Проклят" })
    .click()
  await panel.getByRole("button", { name: "+ Ещё один источник" }).click()
  await panel.getByLabel("Источник состояния Страж").fill("Амулет")
  await panel.getByRole("button", { name: "Добавить состояние" }).click()
  await expect
    .poll(
      () =>
        (scene.items[0].metadata[CONDITIONS_KEY] as { effects?: unknown[] })?.effects
          ?.length,
    )
    .toBe(2)
  await panel.getByRole("button", { name: "Снять Проклят · Кольцо у Страж" }).click()
  await expect
    .poll(async () =>
      (await master.evaluate(() => (window as MockWindow).__obrMock.local)).some(
        item => item.name === "REcombat · condition-cursed",
      ),
    )
    .toBe(true)
  await panel.getByRole("button", { name: "Снять Проклят · Амулет у Страж" }).click()
  await expect
    .poll(async () =>
      (await master.evaluate(() => (window as MockWindow).__obrMock.local)).some(
        item => item.name === "REcombat · condition-cursed",
      ),
    )
    .toBe(false)
  expect(scene.errors).toEqual([])
})

test("token details use the viewer's visibility, including live changes and the embedded LSS sheet", async ({
  context,
}) => {
  const scene = new SharedScene()
  const id = "6a0100101010101010101010"
  const url = `${LSS_ORIGIN}/characters/digital/${id}/`
  const requests: string[] = []
  await context.route(`${LSS_ORIGIN}/**`, async route => {
    requests.push(route.request().url())
    await route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: "<h1>Проверка прав в LSS</h1>",
    })
  })
  const build = (statsHidden: boolean, owner = "Лена", hp = 0): Image => ({
    ...token,
    createdUserId: owner,
    metadata: {
      [PROFILE_KEY]: {
        ...(token.metadata[PROFILE_KEY] as object),
        hp,
        maxHp: 38,
        tempHp: 5,
        ac: 12,
        initiative: 3,
        statsHidden,
        lss: { characterId: id, url, provider: "character-api", sync: true },
      },
    },
  })
  scene.items = [build(true)]
  const open = async (viewer: string) => {
    const page = await scene.page(context, viewer, "PLAYER", "/background.html")
    await background(scene, page)
    await installModalHost(page)
    await page.setViewportSize({ width: 320, height: 900 })
    await clickMenu(page, MENU.data)
    const frame = await modalFrame(page, "data")
    await expect(frame.getByRole("heading", { name: "Страж" })).toBeVisible()
    await expect(frame.locator("form,input,select,.token-gm-actions")).toHaveCount(0)
    return frame
  }

  const other = await open("Зритель")
  await expect(other.getByText("ХП и КЗ скрыты мастером")).toBeVisible()
  await expect(other.locator(".health-line.critical i")).toHaveAttribute(
    "style",
    "width: 0%;",
  )
  await expect(
    other.locator(".token-figures,.health-line b,.armor-icon,a,iframe"),
  ).toHaveCount(0)
  expect(await other.locator("body").innerHTML()).not.toContain(id)
  expect(requests).toEqual([])

  const owner = await open("Лена")
  await expect(owner.locator(".token-byline")).toContainText("Ваш персонаж")
  await expect(owner.locator(".token-hp")).toContainText("0/ 38+5")
  await expect(owner.locator(".token-ac")).toContainText("12")
  await expect(owner.getByRole("link", { name: "Открыть в LSS ↗" })).toHaveAttribute(
    "href",
    url,
  )
  await expect(owner.frameLocator("iframe").getByRole("heading")).toHaveText(
    "Проверка прав в LSS",
  )
  expect(requests).toEqual([`${LSS_ORIGIN}/iframe/characters/digital/${id}/`])
  expect(
    await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)

  const update = (items: Image[]) =>
    owner.evaluate(items => (window as MockWindow).__obrMock.receiveItems(items), items)
  await update([build(false, "Лена", 23)])
  await expect(owner.locator(".token-hp")).toContainText("23/ 38+5")
  expect(requests).toHaveLength(1)
  await update([build(true, "Другой", 2)])
  await expect(owner.getByText("ХП и КЗ скрыты мастером")).toBeVisible()
  await expect(owner.locator(".health-line.critical i")).toHaveCSS(
    "background-color",
    "rgb(239, 73, 64)",
  )
  await expect(owner.locator("a,iframe,.token-figures,.health-line b")).toHaveCount(0)
  // Revealing a token must not silently open a different sheet in an existing view.
  const rebound = build(false)
  const otherId = "6a0100101010101010101011"
  Object.assign(rebound.metadata[PROFILE_KEY] as object, {
    lss: { characterId: otherId, provider: "character-api", sync: true },
  })
  await update([rebound])
  await expect(owner.getByRole("status")).toContainText("Привязка изменилась")
  await expect(owner.locator("a,iframe")).toHaveCount(0)
  expect(requests).toHaveLength(1)

  await other.evaluate(
    items => (window as MockWindow).__obrMock.receiveItems(items),
    [build(false)],
  )
  await expect(other.frameLocator("iframe").getByRole("heading")).toBeVisible()
  await other.evaluate(
    items => (window as MockWindow).__obrMock.receiveItems(items),
    [build(true)],
  )
  await expect(other.locator("a,iframe,.token-figures")).toHaveCount(0)
  await update([])
  await expect(owner.getByRole("status")).toContainText("Токен удалён")
  await expect(owner.getByRole("heading")).toHaveCount(0)
  expect(scene.writes).toEqual([])
  expect(scene.errors).toEqual([])
})

test("opening a new token from the action panel shows no invented stats or player editor", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [{ ...token, metadata: {} }]
  const page = await scene.page(context, "Игрок")
  await installModalHost(page)
  await page.evaluate(id => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = [id]
  }, TOKEN_ID)
  await page.getByRole("button", { name: "Данные токена", exact: true }).click()
  const frame = await modalFrame(page, "data")
  await expect(frame.getByText("Показатели пока не заполнены")).toBeVisible()
  await expect(
    frame.locator("form,input,select,.token-figures,.health-line,a,iframe"),
  ).toHaveCount(0)
  expect(scene.writes).toEqual([])
  expect(scene.errors).toEqual([])
})

test("background token menus add once across clients and edit a real token modal with the tracker closed", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [structuredClone(token)]
  const master = await scene.page(context, "Мастер", "GM", "/background.html")
  const player = await scene.page(context, "Игрок", "PLAYER", "/background.html")
  await background(scene, master)
  await background(scene, player)
  await installModalHost(master)
  await master.setViewportSize({ width: 640, height: 1050 })

  await Promise.all([clickMenu(master, MENU.add), clickMenu(player, MENU.add)])
  await expect.poll(async () => (await snapshot(master)).combatants.length).toBe(1)
  await expect.poll(async () => (await snapshot(player)).combatants.length).toBe(1)
  expect((await snapshot(master)).combatants[0]).toMatchObject({
    tokenId: TOKEN_ID,
    hp: 18,
    maxHp: 25,
    ac: 14,
    bonus: 3,
    initiative: 17,
    lss: { characterId: "menu-hero" },
  })

  await clickMenu(master, MENU.data)
  const opens = await master.evaluate(() => (window as MenuWindow).__obrMock.modalOpens)
  expect(opens).toHaveLength(1)
  expect(opens[0].id).toBe(MODAL_ID)
  const openedUrl = new URL(opens[0].url)
  expect(openedUrl.pathname).toBe("/token.html")
  expect(openedUrl.searchParams.get("token")).toBe(TOKEN_ID)
  expect(openedUrl.searchParams.get("tab")).toBe("data")
  const modal = await modalFrame(master, "data")
  await expect(modal.getByRole("heading", { name: "Страж" })).toBeVisible()
  await expect(modal.locator(".token-hp")).toContainText("18/ 25")
  await expect(modal.getByRole("form")).toHaveCount(0)
  await modal.getByRole("button", { name: "Редактировать", exact: true }).click()
  const form = modal.getByRole("form", { name: "Карточка токена Страж", exact: true })
  await expect(form.getByLabel("Текущие ХП", { exact: true })).toHaveValue("18")
  await expect(form.getByLabel("Максимальные ХП", { exact: true })).toHaveValue("25")
  await expect(form.getByLabel("Класс защиты", { exact: true })).toHaveValue("14")
  await expect(form.getByLabel("Бонус инициативы", { exact: true })).toHaveValue("3")
  await expect(form.getByLabel("Инициатива", { exact: true })).toHaveValue("17")
  const effect = form.getByRole("region", { name: "Временное КЗ Страж" })
  await effect.getByLabel("Временное КЗ Страж", { exact: true }).fill("22")
  await effect.getByLabel("Раунды временного КЗ Страж", { exact: true }).fill("3")
  await effect.getByLabel("Раунды временного КЗ Страж", { exact: true }).press("Enter")
  await expect(effect.getByRole("button", { name: "Снять эффект" })).toBeVisible()
  await expect
    .poll(async () => (await snapshot(player)).combatants[0])
    .toMatchObject({
      ac: 14,
      temporaryAc: { value: 22, duration: 3, remaining: 3 },
    })
  await effect.getByRole("button", { name: "Снять эффект" }).click()
  await expect
    .poll(async () => (await snapshot(player)).combatants[0].temporaryAc)
    .toBeNull()
  await expect(form).toBeVisible()
  await form.getByLabel("Текущие ХП", { exact: true }).fill("12")
  await form.getByLabel("Класс защиты", { exact: true }).fill("16")
  await form.getByLabel("Бонус инициативы", { exact: true }).fill("5")
  await form.getByLabel("Инициатива", { exact: true }).fill("22")
  await master.screenshot({
    path: "test-results-menu/token-modal-560px.png",
    fullPage: true,
  })
  await master.setViewportSize({ width: 400, height: 1050 })
  expect(await modal.evaluate(() => innerWidth)).toBe(400)
  expect(
    await modal.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
  await master.screenshot({
    path: "test-results-menu/token-modal-400px.png",
    fullPage: true,
  })
  await form.getByRole("button", { name: "Сохранить карточку", exact: true }).click()
  await expect
    .poll(() => scene.items[0].metadata[PROFILE_KEY])
    .toMatchObject({ hp: 12, maxHp: 25, ac: 16, bonus: 5, initiative: 22 })
  await expect
    .poll(async () => (await snapshot(player)).combatants[0])
    .toMatchObject({ hp: 12, ac: 16, bonus: 5, initiative: 22 })
  const saved = structuredClone(scene.items[0].metadata[PROFILE_KEY])
  const writes = scene.writes.length
  await Promise.all([clickMenu(master, MENU.add), clickMenu(player, MENU.add)])
  expect((await snapshot(master)).combatants).toHaveLength(1)
  expect((await snapshot(player)).combatants).toHaveLength(1)
  expect(scene.items[0].metadata[PROFILE_KEY]).toEqual(saved)
  expect(scene.writes).toHaveLength(writes)
  await clickMenu(master, MENU.data)
  const reopened = await modalFrame(master, "data")
  await reopened.getByRole("button", { name: "Состояния", exact: true }).click()
  const conditionModal = await modalFrame(master, "conditions")
  await expect(
    conditionModal.getByRole("region", { name: "Состояния Страж" }),
  ).toBeVisible()
  await expect
    .poll(() =>
      master
        .frames()
        .some(
          frame =>
            new URL(frame.url(), "http://127.0.0.1:4175").pathname === "/token.html",
        ),
    )
    .toBe(false)
  scene.assertAtomicWrites()
  expect(scene.errors).toEqual([])
})
