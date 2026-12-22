import { expect, test, type Page } from "@playwright/test"
import type { Image, Item } from "@owlbear-rodeo/sdk"
import { SharedScene, add, edit, rows, type MockWindow } from "./room"
import { readTokenProfile } from "../../src/tokenData"

const token: Image = {
  id: "wolf-token",
  type: "IMAGE",
  name: "Волк",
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
  lastModified: "2026-11-15T00:00:00.000Z",
  image: {
    width: 150,
    height: 150,
    mime: "image/png",
    url: "https://example.test/wolf.png",
  },
  grid: { dpi: 150, offset: { x: 0, y: 0 } },
}

const localItems = (page: Page) =>
  page.evaluate(() => (window as MockWindow).__obrMock.local)
const rings = async (page: Page) =>
  (await localItems(page)).filter(item => item.name.endsWith("turn-mark"))
const labels = async (page: Page) =>
  (await localItems(page)).filter(item => item.type === "TEXT")

async function mountBackground(page: Page) {
  // Exercise the actual overlay lifecycle. Separate audio iframe activation and
  // actual output samples are checked by audio.spec.ts.
  await page.evaluate(async () => {
    const source = "/src/background.ts"
    await import(source)
  })
}

test("token stats and turn halo survive a reload without shared drawings", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [structuredClone(token)]
  const page = await scene.page(context, "Мастер", "GM")
  await mountBackground(page)
  await page.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["wolf-token"]
  })
  await page.getByRole("button", { name: "＋ Выделенные токены", exact: true }).click()
  await expect(rows(page)).toHaveCount(1)
  await expect.poll(async () => (await labels(page)).length).toBe(2)
  await add(page, "Лучник")
  await edit(page, "Максимум ХП Волк", "30")
  await edit(page, "ХП Волк", "27")
  await edit(page, "КЗ Волк", "15")
  await edit(page, "Инициатива Волк", "20")
  await edit(page, "Инициатива Лучник", "10")
  await expect.poll(async () => JSON.stringify(await labels(page))).toContain("27/30")
  await expect
    .poll(async () =>
      (await labels(page)).find(item => item.name.endsWith("shield-value")),
    )
    .toMatchObject({ text: { plainText: "15" } })
  await page.getByRole("button", { name: /^Начать бой/ }).click()
  await expect
    .poll(async () => (await rings(page)).map(item => item.attachedTo))
    .toEqual([token.id])

  await page.getByRole("button", { name: /^Следующий ход/ }).click()
  await expect.poll(async () => (await rings(page)).length).toBe(0)
  await edit(page, "ХП Волк", "26")
  await expect(page.locator(".sync")).toHaveText("● Сохранено")
  await page.getByRole("button", { name: /^Следующий ход/ }).click()
  await expect
    .poll(async () => (await rings(page)).map(item => item.attachedTo))
    .toEqual([token.id])
  await page.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.receiveMetadata(mock.metadata)
    mock.receiveMetadata(mock.metadata)
  })
  await expect(page.locator(".sync")).toHaveText("● Сохранено")

  const persisted = structuredClone(scene.metadata)
  await page.reload()
  await expect(rows(page)).toHaveCount(2)
  await mountBackground(page)
  // Trigger an unchanged snapshot as a background page would receive on loading.
  await page.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.receiveMetadata(mock.metadata)
  })
  await expect
    .poll(async () => (await rings(page)).map(item => item.attachedTo))
    .toEqual([token.id])
  await expect.poll(async () => JSON.stringify(await labels(page))).toContain("26/30")
  expect(scene.metadata).toEqual(persisted)
  expect(scene.items).toHaveLength(1)
  expect(scene.items[0]).toEqual({ ...token, metadata: expect.any(Object) })
  expect(readTokenProfile(scene.items[0])).toMatchObject({
    hp: 26,
    maxHp: 30,
    ac: 15,
    initiative: 20,
  })
  expect(
    (await localItems(page)).every((item: Item) => item.attachedTo === token.id),
  ).toBe(true)
  scene.assertAtomicWrites()
  expect(scene.errors).toEqual([])
})

test("both clients keep every local marker with a moving token", async ({ context }) => {
  const scene = new SharedScene("shared")
  scene.items = [structuredClone(token)]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок", "PLAYER")
  await Promise.all([mountBackground(gm), mountBackground(player)])
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["wolf-token"]
  })
  await gm.getByRole("button", { name: "＋ Выделенные токены", exact: true }).click()
  await expect(rows(player)).toHaveCount(1)
  await gm.getByRole("button", { name: /^Начать бой/ }).click()
  for (const page of [gm, player]) {
    await expect
      .poll(async () => (await localItems(page)).length)
      .toBeGreaterThanOrEqual(9)
    await expect.poll(async () => (await rings(page)).length).toBe(1)
  }
  const before = await Promise.all([gm, player].map(localItems))
  const move = async (position: { x: number; y: number }) => {
    scene.items = scene.items.map(item => ({ ...item, position }))
    await Promise.all(
      [gm, player].map(page =>
        page.evaluate(
          items => (window as MockWindow).__obrMock.receiveItems(items),
          scene.items,
        ),
      ),
    )
  }
  const check = async (dx: number, dy: number) => {
    for (const [index, page] of [gm, player].entries()) {
      await expect
        .poll(async () => {
          const now = await localItems(page)
          return (
            before[index].length === now.length &&
            before[index].every(old => {
              const current = now.find(item => item.id === old.id)
              return (
                current &&
                Math.abs(current.position.x - old.position.x - dx) < 0.001 &&
                Math.abs(current.position.y - old.position.y - dy) < 0.001
              )
            })
          )
        })
        .toBe(true)
    }
  }
  await move({ x: 700, y: 450 })
  await check(400, 150)
  await move({ x: 350, y: 600 })
  await move({ x: 300, y: 300 })
  await check(0, 0)
  expect(scene.errors).toEqual([])
})

test("temporary AC syncs across players and changes the token shield until its rounds expire", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [structuredClone(token)]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок", "PLAYER")
  await gm.setViewportSize({ width: 400, height: 900 })
  await Promise.all([mountBackground(gm), mountBackground(player)])
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["wolf-token"]
  })
  await gm.getByRole("button", { name: "＋ Выделенные токены", exact: true }).click()
  await expect(rows(player)).toHaveCount(1)
  await add(gm, "Лучник")
  await edit(gm, "КЗ Волк", "15")
  await edit(gm, "Инициатива Волк", "20")
  await edit(gm, "Инициатива Лучник", "10")
  await gm.getByRole("button", { name: /^Начать бой/ }).click()
  await gm.getByLabel("Параметры Волк").click()
  const effect = gm.getByRole("region", { name: "Временное КЗ Волк" })
  await effect.getByLabel("Временное КЗ Волк", { exact: true }).fill("41")
  await effect.getByRole("button", { name: "Применить временное КЗ" }).click()
  await expect(effect.getByRole("alert")).toContainText("от 0 до 40")
  await expect(gm.getByLabel("КЗ Волк", { exact: true })).toHaveValue("15")
  await effect.getByLabel("Временное КЗ Волк", { exact: true }).fill("21")
  await effect.getByLabel("Раунды временного КЗ Волк", { exact: true }).fill("2")
  await effect.getByRole("button", { name: "Применить временное КЗ" }).click()
  for (const page of [gm, player]) {
    await expect(page.getByLabel("КЗ Волк", { exact: true })).toHaveValue("21")
    await expect(
      page.getByText("Временное КЗ 21 · осталось раундов: 2 · основное КЗ 15"),
    ).toBeVisible()
    await expect
      .poll(async () =>
        (await localItems(page)).find(item => item.name.endsWith("shield")),
      )
      .toMatchObject({ style: { fillColor: "#2375c4" } })
  }
  expect(
    await gm.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
  await gm.screenshot({
    path: "test-results/recombat-temporary-ac-400.png",
    fullPage: true,
  })
  await edit(player, "КЗ Волк", "20")
  await expect(
    gm.getByText("Временное КЗ 20 · осталось раундов: 2 · основное КЗ 15"),
  ).toBeVisible()
  await edit(gm, "КЗ Волк", "21")
  await expect(player.getByLabel("КЗ Волк", { exact: true })).toHaveValue("21")
  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  await expect(
    gm.getByText("Временное КЗ 21 · осталось раундов: 2 · основное КЗ 15"),
  ).toBeVisible()
  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  await expect(
    player.getByText("Временное КЗ 21 · осталось раундов: 1 · основное КЗ 15"),
  ).toBeVisible()
  await edit(gm, "Основное КЗ Волк", "17")
  await expect(player.getByLabel("КЗ Волк", { exact: true })).toHaveValue("21")
  await expect(gm.locator(".sync")).toHaveText("● Сохранено")
  await Promise.all([gm.reload(), player.reload()])
  await Promise.all([mountBackground(gm), mountBackground(player)])
  await expect(
    player.getByText("Временное КЗ 21 · осталось раундов: 1 · основное КЗ 17"),
  ).toBeVisible()
  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  for (const page of [gm, player]) {
    await expect(page.getByLabel("КЗ Волк", { exact: true })).toHaveValue("17")
    await expect
      .poll(async () =>
        (await localItems(page)).find(item => item.name.endsWith("shield")),
      )
      .toMatchObject({ style: { fillColor: "#607180" } })
  }
  await expect.poll(() => readTokenProfile(scene.items[0]).temporaryAc).toBeNull()
  await gm.getByRole("button", { name: "Предыдущий ход" }).click()
  await expect(player.getByLabel("КЗ Волк", { exact: true })).toHaveValue("21")
  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  await expect(player.getByLabel("КЗ Волк", { exact: true })).toHaveValue("17")
  scene.assertAtomicWrites()
  expect(scene.errors).toEqual([])
})
