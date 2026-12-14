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

test("background token menus add once across clients and edit a real token modal with the tracker closed", async ({
  context,
}) => {
  const scene = new SharedScene()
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
