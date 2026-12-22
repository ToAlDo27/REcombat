import { expect, test, type Page } from "@playwright/test"
import type { Image, Item } from "@owlbear-rodeo/sdk"
import { SharedScene, add, edit, rows, type MockWindow } from "./room"
import { readTokenProfile } from "../../src/tokenData"
import { installModalHost, modalFrame } from "./modal-host"

const token: Image = {
  id: "conditions-hero",
  type: "IMAGE",
  name: "Страж",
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
    url: "https://example.test/guard.png",
  },
  grid: { dpi: 150, offset: { x: 0, y: 0 } },
}
const local = (page: Page) => page.evaluate(() => (window as MockWindow).__obrMock.local)
const marker = async (page: Page, name: string) =>
  (await local(page)).find((item: Item) => item.name === `REcombat · condition-${name}`)

async function background(page: Page) {
  await page.evaluate(async () => {
    const entry = "/src/background.ts"
    await import(entry)
  })
}

test("conditions, sources, timers and token markers synchronize for two players", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [structuredClone(token)]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок", "PLAYER")
  await gm.setViewportSize({ width: 400, height: 900 })
  await Promise.all([
    background(gm),
    background(player),
    installModalHost(gm),
    installModalHost(player),
  ])
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["conditions-hero"]
  })
  await gm.getByRole("button", { name: "＋ Выделенные токены", exact: true }).click()
  await expect(rows(player)).toHaveCount(1)
  await add(gm, "Лучник")
  await edit(gm, "Инициатива Страж", "20")
  await edit(gm, "Инициатива Лучник", "10")
  await gm.getByRole("button", { name: /^Начать бой/ }).click()
  const gmCard = gm.getByTestId("combatant-token:conditions-hero")
  const playerCard = player.getByTestId("combatant-token:conditions-hero")
  await Promise.all([
    gmCard.getByRole("button", { name: /^Состояния/ }).click(),
    playerCard.getByRole("button", { name: /^Состояния/ }).click(),
  ])
  const gmModal = await modalFrame(gm, "conditions")
  const playerModal = await modalFrame(player, "conditions")
  const gmPanel = gmModal.getByRole("region", { name: "Состояния Страж" })
  const playerPanel = playerModal.getByRole("region", { name: "Состояния Страж" })
  await gmModal.getByRole("button", { name: "Отравлен" }).click()
  await gmPanel.getByLabel("Указать срок").check()
  await gmPanel.getByLabel("Раунды состояния Страж").fill("2")
  await gmPanel.getByLabel("Источник состояния Страж").fill("Яд")
  await playerModal.getByRole("button", { name: "Проклят" }).click()
  await playerPanel.getByLabel("Источник состояния Страж").fill("Проклятие")
  await Promise.all([
    gmPanel.getByRole("button", { name: "Добавить состояние" }).click(),
    playerPanel.getByRole("button", { name: "Добавить состояние" }).click(),
  ])
  for (const page of [gm, player]) {
    await expect.poll(async () => !!(await marker(page, "poisoned"))).toBe(true)
    await expect.poll(async () => !!(await marker(page, "cursed"))).toBe(true)
    await expect
      .poll(async () => (await marker(page, "icon-poisoned"))?.type)
      .toBe("PATH")
    await expect.poll(async () => (await marker(page, "icon-cursed"))?.type).toBe("PATH")
    expect(await marker(page, "label-poisoned")).toBeUndefined()
    const card = page.getByTestId("combatant-token:conditions-hero")
    await expect(card.getByRole("img", { name: "Отравлен" })).toBeVisible()
    await expect(card.getByRole("img", { name: "Проклят" })).toBeVisible()
    expect(
      await card
        .locator(".condition-card-icon")
        .evaluateAll(icons => icons.map(icon => icon.getAttribute("aria-label"))),
    ).toEqual(["Отравлен", "Проклят"])
  }
  // The Owlbear tool receives pointer events only while its mode is active.
  // Its hint must stay local to the person inspecting the marker.
  const modeId = "com.toaldo27.recombat/condition-inspect-mode"
  const inspect = async (page: Page, point: { x: number; y: number }) => {
    await expect
      .poll(() =>
        page.evaluate(
          id => (window as MockWindow).__obrMock.toolModes.some(mode => mode.id === id),
          modeId,
        ),
      )
      .toBe(true)
    await page.evaluate(
      ({ id, point }) => {
        const mode = (window as MockWindow).__obrMock.toolModes.find(
          item => item.id === id,
        )!
        const context = {
          activeTool: "com.toaldo27.recombat/condition-inspect",
          metadata: {},
        }
        mode.onActivate?.(context)
        mode.onToolMove?.(context, {
          pointerPosition: point,
          altKey: false,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
        })
      },
      { id: modeId, point },
    )
  }
  const gmMarker = await marker(gm, "poisoned")
  await inspect(gm, gmMarker!.position)
  await expect
    .poll(
      async () =>
        (await local(gm)).find(item => item.name === "REcombat · подсказка состояния")
          ?.description,
    )
    .toBe("Отравлен")
  expect(
    (await local(player)).some(item => item.name === "REcombat · подсказка состояния"),
  ).toBe(false)
  const playerMarker = await marker(player, "cursed")
  await inspect(player, playerMarker!.position)
  await expect
    .poll(
      async () =>
        (await local(player)).find(item => item.name === "REcombat · подсказка состояния")
          ?.description,
    )
    .toBe("Проклят")
  await Promise.all(
    [gm, player].map(page =>
      page.evaluate(id => {
        const mode = (window as MockWindow).__obrMock.toolModes.find(
          item => item.id === id,
        )!
        mode.onDeactivate?.({
          activeTool: "com.toaldo27.recombat/condition-inspect",
          metadata: {},
        })
      }, modeId),
    ),
  )
  await expect
    .poll(async () =>
      (await local(gm)).some(item => item.name === "REcombat · подсказка состояния"),
    )
    .toBe(false)
  await expect
    .poll(async () =>
      (await local(player)).some(item => item.name === "REcombat · подсказка состояния"),
    )
    .toBe(false)
  await expect.poll(() => readTokenProfile(scene.items[0]).conditions?.length).toBe(2)
  await expect(playerPanel.getByText("Яд · 2 р. · смена раунда")).toBeVisible()
  expect(
    await gm.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
  expect(
    await gmModal.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
  await gm.screenshot({ path: "test-results/conditions-400.png", fullPage: true })

  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  await expect(playerPanel.getByText("Яд · 1 р. · смена раунда")).toBeVisible()
  await playerPanel
    .getByRole("button", { name: "Изменить Отравлен · Яд у Страж" })
    .click()
  await playerPanel.getByLabel("Источник состояния Страж").fill("Яд ловушки")
  await playerPanel.getByRole("button", { name: "Сохранить изменения" }).click()
  await expect(gmPanel.getByText("Яд ловушки · 1 р. · смена раунда")).toBeVisible()
  await inspect(player, (await marker(player, "poisoned"))!.position)
  await expect
    .poll(async () =>
      (await local(player)).some(item => item.name === "REcombat · подсказка состояния"),
    )
    .toBe(true)
  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  await gm.getByRole("button", { name: /^Следующий ход/ }).click()
  await expect.poll(async () => !!(await marker(player, "poisoned"))).toBe(false)
  await expect
    .poll(
      async () =>
        (await local(player)).find(item => item.name === "REcombat · подсказка состояния")
          ?.description,
    )
    .toBe("Проклят")
  await expect.poll(async () => !!(await marker(player, "icon-poisoned"))).toBe(false)
  await expect(playerCard.getByRole("img", { name: "Отравлен" })).toHaveCount(0)
  await expect(playerCard.getByRole("img", { name: "Проклят" })).toBeVisible()
  await expect.poll(async () => !!(await marker(player, "cursed"))).toBe(true)
  await gmModal.getByText("Журнал состояний и раундов").click()
  await expect(gmModal.getByText(/Раунд 3 · Страж: Отравлен — срок истёк/)).toBeVisible()
  await gm.getByRole("button", { name: "Предыдущий ход" }).click()
  await expect.poll(async () => !!(await marker(player, "poisoned"))).toBe(true)
  await expect(playerPanel.getByText("Яд ловушки · 1 р. · смена раунда")).toBeVisible()
  await gmModal.getByLabel("Участник для состояний").selectOption({ label: "Лучник" })
  await expect(gmModal.getByRole("region", { name: "Состояния Лучник" })).toBeVisible()
  await gmModal.getByLabel("Участник для состояний").selectOption({ label: "Страж" })
  await expect(gmModal.getByText("Яд ловушки · 1 р. · смена раунда")).toBeVisible()
  await gm.reload()
  await background(gm)
  // The mock shares a page with the action; relay the unchanged scene to the
  // newly mounted background, just as a separate Owlbear frame receives it.
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.receiveMetadata(mock.metadata)
  })
  await expect.poll(async () => (await marker(gm, "icon-poisoned"))?.type).toBe("PATH")
  await expect.poll(async () => (await marker(gm, "icon-cursed"))?.type).toBe("PATH")
  await expect(
    gm
      .getByTestId("combatant-token:conditions-hero")
      .getByRole("img", { name: "Отравлен" }),
  ).toBeVisible()
  scene.assertAtomicWrites()
  expect(scene.errors).toEqual([])
})

test("condition icons show a readable tooltip on hover and keyboard focus", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [structuredClone(token)]
  const gm = await scene.page(context, "Мастер", "GM")
  await gm.setViewportSize({ width: 360, height: 900 })
  await Promise.all([background(gm), installModalHost(gm)])
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["conditions-hero"]
  })
  await gm.getByRole("button", { name: "＋ Выделенные токены", exact: true }).click()
  const card = gm.getByTestId("combatant-token:conditions-hero")
  await card.getByRole("button", { name: /^Состояния/ }).click()
  const modal = await modalFrame(gm, "conditions")
  await modal.getByRole("button", { name: "Отравлен" }).click()
  await modal
    .getByRole("region", { name: "Состояния Страж" })
    .getByRole("button", { name: "Добавить состояние" })
    .click()
  await modal.getByLabel("Закрыть окно состояний").click()
  const icon = card.getByRole("img", { name: "Отравлен" })
  await icon.hover()
  const tooltip = gm.getByRole("tooltip")
  await expect(tooltip).toHaveText("Отравлен")
  const bounds = await tooltip.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(360)
  await gm.mouse.move(350, 10)
  await expect(tooltip).toHaveCount(0)
  await icon.focus()
  await expect(tooltip).toHaveText("Отравлен")
  await gm.keyboard.press("Escape")
  await expect(tooltip).toHaveCount(0)
  expect(scene.errors).toEqual([])
})
