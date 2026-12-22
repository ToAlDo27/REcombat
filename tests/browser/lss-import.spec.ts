import { expect, test, type Page } from "@playwright/test"
import { SharedScene, add, rows, type MockWindow } from "./room"
import { installModalHost, modalFrame } from "./modal-host"
import { startLssMock, token } from "./lss-mock"
import type { Snapshot } from "../../src/types"
import { readTokenProfile } from "../../src/tokenData"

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
const send = async (page: Page, type: string, data: unknown) => {
  // Loading the background module starts the connection asynchronously.
  await page.waitForFunction(() => "__sendLssEvent" in window)
  await page.evaluate(
    ({ type, data }) => {
      const source = window as Window & {
        __sendLssEvent: (type: string, data: unknown) => void
      }
      source.__sendLssEvent(type, data)
    },
    { type, data },
  )
}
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
  const scene = new SharedScene("shared")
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
  const scene = new SharedScene("shared")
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
  const scene = new SharedScene("shared")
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

test("the GM can automate a legacy connection and share only the invite with players", async ({
  context,
  browser,
}) => {
  const scene = new SharedScene("shared")
  const gm = await scene.page(context, "Мастер", "GM")
  const guests = await browser.newContext({ viewport: { width: 350, height: 800 } })
  try {
    const player = await scene.page(guests, "Игрок")
    await startLssMock(gm, "Мастер", snapshot(first, 22))
    await send(gm, "roster", { characters: roster.slice(0, 1) })
    await gm.locator(".lss-connection summary").click()
    const automatic = gm.getByRole("checkbox", { name: /Автоматически добавлять/ })
    const sharing = gm.getByRole("checkbox", { name: /Показывать код игрокам/ })
    await expect(automatic).not.toBeChecked()
    await expect(sharing).not.toBeChecked()
    await expect(
      gm.getByRole("button", { name: "Добавить всех в REcombat" }),
    ).toBeEnabled()
    await expect(rows(gm)).toHaveCount(0)
    const code = player.getByText("ABC123", { exact: true })
    await expect(code).toHaveCount(0)
    await sharing.check()
    await expect(code).toBeVisible()
    await expect(
      player.getByRole("button", { name: "Скопировать код LSS" }),
    ).toBeVisible()
    await expect(rows(player)).toHaveCount(0)
    await expect(player.getByRole("checkbox", { name: /Показывать код/ })).toHaveCount(0)
    await player
      .locator(".lss-invite")
      .screenshot({ path: "test-results/lss-player-code.png" })
    const late = await scene.page(guests, "Новый игрок")
    await expect(late.getByText("ABC123", { exact: true })).toBeVisible()
    await late.evaluate(async () => {
      const { default: sdk } = await import("/tests/browser/mock-obr.ts")
      const { LSS_INVITATION } = await import("/src/lssProtocol.ts")
      await sdk.broadcast.sendMessage(
        LSS_INVITATION,
        { type: "invite", code: "FORGED" },
        { destination: "REMOTE" },
      )
    })
    await expect(player.getByText("FORGED")).toHaveCount(0)
    await expect(code).toBeVisible()
    await automatic.check()
    await expect.poll(() => participant(player, first)).toMatchObject({ hp: 22 })
    await gm.setViewportSize({ width: 365, height: 850 })
    await gm
      .locator(".lss-connection")
      .screenshot({ path: "test-results/lss-auto-gm.png" })
    await sharing.uncheck()
    await expect(code).toHaveCount(0)
    await expect(late.locator(".lss-invite")).toHaveCount(0)
    await send(gm, "character", snapshot(second, 11))
    await send(gm, "roster", { characters: roster })
    await send(gm, "roll", {
      id: "same-frame",
      characterId: second,
      roll: { record: { total: 16, meta: { kind: "initiative" }, visibility: "all" } },
    })
    await expect
      .poll(() => participant(player, second))
      .toMatchObject({ hp: 11, initiative: 16 })
    await expect(rows(gm)).toHaveCount(2)
    const firstCard = gm.getByTestId("combatant-lss:" + first)
    await firstCard.getByRole("checkbox", { name: "Выбрать Гоблин" }).check()
    await gm.getByRole("button", { name: "Убрать из боя", exact: true }).click()
    await gm.getByRole("button", { name: "Убрать", exact: true }).click()
    await expect(rows(player)).toHaveCount(1)
    await send(gm, "roster", { characters: roster })
    await send(gm, "roll", {
      id: "after-removal",
      characterId: second,
      roll: { record: { total: 18, meta: { kind: "initiative" }, visibility: "all" } },
    })
    await expect.poll(() => participant(player, second)).toMatchObject({ initiative: 18 })
    await expect(rows(player)).toHaveCount(1)
    await gm.reload()
    await expect(rows(gm)).toHaveCount(1)
    await startLssMock(gm, "Мастер", snapshot(second, 11), true)
    await send(gm, "character", snapshot(first, 22))
    await send(gm, "roster", { characters: roster })
    await gm.locator(".lss-connection summary").click()
    await expect(automatic).toBeChecked()
    await expect(sharing).not.toBeChecked()
    await expect(gm.getByRole("button", { name: /Вернуть в бой.*00ab01/ })).toBeEnabled()
    await expect(rows(gm)).toHaveCount(1)
    await gm.getByRole("button", { name: /Вернуть в бой.*00ab01/ }).click()
    await expect(rows(player)).toHaveCount(2)
    await expect.poll(async () => (await read(gm)).removedLssIds).toEqual([])
    await sharing.check()
    await expect(code).toBeVisible()
    await gm.getByRole("button", { name: "Отключить LSS" }).click()
    await expect(code).toHaveCount(0)
    await expect(rows(player)).toHaveCount(2)
    for (const data of [
      JSON.stringify(scene.metadata),
      await player.evaluate(() => JSON.stringify(localStorage)),
    ])
      expect(data).not.toMatch(/ABC123|mock-refresh|mock-access/u)
    expect(scene.errors).toEqual([])
    scene.assertAtomicWrites()
  } finally {
    await guests.close()
  }
})

test("a GM's background waits for a ready scene, imports once and ignores local fake rosters", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  const gm = await scene.page(context, "Мастер", "GM", "/background.html")
  await expect.poll(async () => (await read(gm)).ready).toBe(true)
  await gm.evaluate(async () => {
    const { saveAutomation } = await import("/src/lssAutomation.ts")
    const { lssSessionKey } = await import("/src/lssSession.ts")
    saveAutomation(lssSessionKey("mock-room", "Мастер"), {
      importNew: true,
      showCode: false,
    })
    const state = window as Window & { __obrMock: { setReady: (v: boolean) => void } }
    state.__obrMock.setReady(false)
  })
  await startLssMock(gm, "Мастер", snapshot(first, 22))
  await expect.poll(() => gm.evaluate(() => "__sendLssEvent" in window)).toBe(true)
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await gm.evaluate(async roster => {
    const { default: sdk } = await import("/tests/browser/mock-obr.ts")
    const { LSS_LOCAL_CONTROL } = await import("/src/lssProtocol.ts")
    await sdk.broadcast.sendMessage(
      LSS_LOCAL_CONTROL,
      { type: "roster", characters: roster, connected: true },
      { destination: "LOCAL" },
    )
  }, roster)
  expect(scene.writes).toHaveLength(0)
  await gm.evaluate(() => {
    const state = window as Window & { __obrMock: { setReady: (v: boolean) => void } }
    state.__obrMock.setReady(true)
  })
  await expect.poll(() => participant(gm, first)).toMatchObject({ hp: 22 })
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await send(gm, "roster", { characters: [] })
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await send(gm, "character", snapshot(first, 13, 2))
  await expect.poll(() => participant(gm, first)).toMatchObject({ hp: 13 })
  expect((await read(gm)).combatants).toHaveLength(1)
  expect(
    Object.values(scene.metadata).filter(
      value =>
        value && typeof value === "object" && "kind" in value && value.kind === "add",
    ),
  ).toHaveLength(1)
  expect(scene.errors).toEqual([])
})

test("leaving LSS pauses a placed sheet without losing its turn, and local play survives re-entry", async ({
  context,
}) => {
  test.setTimeout(60_000)
  const writes: string[] = []
  await context.route("https://api.longstoryshort.app/**", async route => {
    const method = route.request().method()
    if (!["GET", "OPTIONS"].includes(method)) writes.push(method)
    return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } })
  })
  const scene = new SharedScene("shared")
  scene.items = [token]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок")
  await gm.setViewportSize({ width: 350, height: 900 })
  const joined = { characters: roster.slice(0, 1) }
  const left = { characters: [] }
  const roll = (id: string, total: number) =>
    send(gm, "roll", {
      id,
      characterId: first,
      roll: { record: { total, meta: { kind: "initiative" }, visibility: "all" } },
    })
  await startLssMock(gm, "Мастер", snapshot(first, 22))
  await send(gm, "roster", joined)
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("checkbox", { name: /Автоматически добавлять/ }).check()
  await expect.poll(() => participant(player, first)).toMatchObject({ hp: 22 })
  await gm.evaluate(
    async ([tokenId, entry]) => {
      const { store } = await import("/src/store.ts")
      await store.bindLssToken(tokenId, entry)
      await store.startCombat()
    },
    [token.id, roster[0]] as const,
  )
  await roll("initial", 16)
  const before = {
    tokenId: token.id,
    hp: 22,
    maxHp: 30,
    tempHp: 4,
    ac: 17,
    initiative: 16,
  }
  await expect.poll(() => participant(player, first)).toMatchObject(before)
  const turn = (await read(player)).turn
  expect(turn.combatantId).toBe("lss:" + first)
  const card = gm.getByTestId("combatant-lss:" + first)
  const hp = card.getByLabel("ХП Гоблин", { exact: true })
  const makeLocal = card.getByRole("button", { name: "Сделать локальным" })
  const paused = player.getByText("Синхронизация на паузе")
  await send(gm, "roster", { characters: [{ name: "broken" }] })
  await expect(gm.getByText("Не удалось прочитать список персонажей LSS.")).toBeVisible()
  await expect(makeLocal).toHaveCount(0)
  await send(gm, "roster", left)
  await expect(paused).toBeVisible()
  await expect(player.getByRole("button", { name: "Сделать локальным" })).toHaveCount(0)
  await expect(hp).toBeDisabled()
  await expect(
    card.getByRole("button", { name: "Бросить инициативу Гоблин" }),
  ).toBeDisabled()
  await expect
    .poll(async () => (await read(player)).tokenProfiles[token.id]?.lss?.paused)
    .toBe(true)
  expect((await read(player)).turn).toEqual(turn)
  expect(await participant(player, first)).toMatchObject(before)
  await card.screenshot({ path: "test-results/lss-paused.png" })
  await expect(
    player.evaluate(async id => {
      const { store } = await import("/src/store.ts")
      return store
        .changeLssLink("lss:" + id, id, "local")
        .catch((error: Error) => error.message)
    }, first),
  ).resolves.toContain("только ведущий")
  await send(gm, "character", snapshot(first, 1, 100))
  await roll("late", 4)
  // Returning with the same snapshot version still releases the pause.
  await send(gm, "roster", joined)
  await send(gm, "character", snapshot(first, 22))
  await expect(paused).toHaveCount(0)
  await expect(hp).toBeEnabled()
  expect(await participant(player, first)).toMatchObject(before)
  await send(gm, "roster", left)
  await expect(makeLocal).toBeVisible()
  await makeLocal.click()
  await expect
    .poll(() => participant(player, first))
    .toMatchObject({ ...before, lss: null, localLssId: first })
  await expect(hp).toBeEnabled()
  await hp.fill("13")
  await hp.press("Enter")
  await expect.poll(() => participant(player, first)).toMatchObject({ hp: 13 })
  await send(gm, "roster", joined)
  await send(gm, "character", snapshot(first, 26, 2))
  await roll("while-local", 8)
  const relink = gm.getByRole("button", { name: /Снова связать.*00ab01/ })
  await expect(relink).toBeVisible()
  await gm
    .locator(".lss-connection")
    .screenshot({ path: "test-results/lss-local-return.png" })
  await expect(rows(player)).toHaveCount(1)
  expect((await read(player)).turn).toEqual(turn)
  expect((await read(player)).tokenProfiles[token.id]).toMatchObject({
    lss: null,
    hp: 13,
    initiative: 16,
  })
  expect(
    await gm.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
  await relink.click()
  await expect
    .poll(() => participant(player, first))
    .toMatchObject({ ...before, hp: 26, lss: { characterId: first } })
  expect((await read(player)).turn).toEqual(turn)
  await gm.getByRole("checkbox", { name: "Выбрать всех" }).check()
  await gm.getByRole("button", { name: "Убрать из боя", exact: true }).click()
  await gm.getByRole("button", { name: "Убрать", exact: true }).click()
  await expect(rows(player)).toHaveCount(0)
  await send(gm, "character", snapshot(first, 27, 3))
  await roll("removed", 1)
  await send(gm, "roster", joined)
  await expect(gm.getByRole("button", { name: /Вернуть в бой.*00ab01/ })).toBeVisible()
  await expect(rows(gm)).toHaveCount(0)
  expect((await read(player)).tokenProfiles[token.id]).toMatchObject({
    hp: 26,
    initiative: 16,
  })
  expect(scene.items.map(item => item.id)).toEqual([token.id])
  await gm.getByRole("button", { name: /Вернуть в бой.*00ab01/ }).click()
  await expect
    .poll(() => participant(player, first))
    .toMatchObject({ tokenId: token.id, hp: 27 })
  expect(writes).toEqual([])
  expect(scene.errors).toEqual([])
  scene.assertAtomicWrites()
})

test("a broken stream leaves an unplaced hero intact, an empty roster after reload pauses only the known member", async ({
  context,
}) => {
  await context.route("https://api.longstoryshort.app/**", route =>
    route.fulfill({ status: 404 }),
  )
  const scene = new SharedScene("shared")
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок")
  await startLssMock(gm, "Мастер", snapshot(first, 22))
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("button", { name: "Добавить всех в REcombat" }).click()
  await expect.poll(() => participant(player, first)).toMatchObject({ hp: 22 })
  await gm.evaluate(() =>
    (window as Window & { __closeLssStream: () => void }).__closeLssStream(),
  )
  await expect(gm.getByText("Нет связи", { exact: true })).toBeVisible()
  expect((await participant(player, first))?.lss?.paused).toBeUndefined()
  await gm.reload()
  await expect(rows(gm)).toHaveCount(1)
  await startLssMock(gm, "Мастер", snapshot(second, 11), true)
  await send(gm, "roster", { characters: roster.slice(1) })
  await expect
    .poll(() => participant(player, first))
    .toMatchObject({ hp: 22, lss: { paused: true } })
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("button", { name: "Сделать локальным" }).click()
  await expect.poll(() => participant(player, first)).toMatchObject({ hp: 22, lss: null })
  await send(gm, "roster", { characters: roster })
  await send(gm, "character", snapshot(first, 19, 2))
  await gm.getByRole("button", { name: "Добавить новых в REcombat" }).click()
  await expect.poll(() => participant(player, second)).toMatchObject({ hp: 11 })
  expect(await participant(player, first)).toMatchObject({ hp: 22, lss: null })
  await gm.getByRole("button", { name: /Снова связать.*00ab01/ }).click()
  await expect
    .poll(() => participant(player, first))
    .toMatchObject({ hp: 19, lss: { characterId: first } })
  await expect(rows(player)).toHaveCount(2)
  expect(scene.errors).toEqual([])
})

test("select all removes just the confirmed selection, including linked heroes, in one scene operation", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок")
  await gm.setViewportSize({ width: 365, height: 965 })
  await startLssMock(gm, "Мастер", snapshot(first, 22))
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("checkbox", { name: /Автоматически добавлять/ }).check()
  await expect.poll(() => participant(player, first)).toMatchObject({ hp: 22 })
  await gm.locator(".lss-connection summary").click()
  await add(gm, "Страж")
  await add(gm, "Эйра")
  await expect(rows(player)).toHaveCount(3)
  const all = gm.getByRole("checkbox", { name: "Выбрать всех" })
  const guard = gm.getByRole("checkbox", { name: "Выбрать Страж", exact: true })
  const remove = gm.getByRole("button", { name: "Убрать из боя", exact: true })
  const confirm = gm.getByRole("button", { name: "Убрать", exact: true })
  await expect(remove).toBeDisabled()
  await all.check()
  await expect(gm.locator(".combatant input[type=checkbox]:checked")).toHaveCount(3)
  await all.uncheck()
  await expect(remove).toBeDisabled()
  await all.check()
  await guard.uncheck()
  await expect(all).toHaveJSProperty("indeterminate", true)
  await expect(gm.getByRole("button", { name: "По отметкам (2)" })).toBeVisible()
  await expect(player.getByRole("checkbox", { name: "Выбрать всех" })).not.toBeChecked()
  await remove.click()
  await expect(confirm).toBeVisible()
  await gm.getByRole("button", { name: "Отмена", exact: true }).click()
  await expect(rows(gm)).toHaveCount(3)
  await remove.click()
  await gm
    .locator(".roster-selection")
    .screenshot({ path: "test-results/recombat-remove-confirm.png" })
  await expect(
    gm.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).resolves.toBe(true)
  await gm.getByRole("button", { name: "Отмена", exact: true }).click()
  await gm.evaluate(() => window.scrollTo(0, 0))
  await gm.screenshot({ path: "test-results/recombat-roster-select.png" })
  await remove.click()
  await add(player, "Прибыл позже")
  await expect(rows(gm)).toHaveCount(4)
  const count = scene.writes.length
  await confirm.click()
  await expect(rows(player)).toHaveCount(2)
  await expect(player.getByText("Страж", { exact: true })).toBeVisible()
  await expect(player.getByText("Прибыл позже", { exact: true })).toBeVisible()
  expect(scene.writes.length).toBe(count + 1)
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await expect.poll(async () => (await read(gm)).removedLssIds).toEqual([first])
  await expect(remove).toBeDisabled()
  await all.check()
  await remove.click()
  await confirm.click()
  await expect(rows(player)).toHaveCount(0)
  await gm.reload()
  await expect(rows(gm)).toHaveCount(0)
  expect(scene.errors).toEqual([])
  scene.assertAtomicWrites()
})

test("concurrent LSS initiative rolls show final totals, ignore duplicate events and keep the sheet bonus separate", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [token]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок")
  const buttons = player.getByRole("button", { name: "Бросить инициативу всем" })
  const commands: { id: string; action: { type: string; intent: string } }[] = []
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization,content-type,accept",
    "access-control-allow-methods": "POST,GET,OPTIONS",
  }
  let finish = () => {}
  const later = new Promise<void>(resolve => {
    finish = resolve
  })
  await context.route("https://api.longstoryshort.app/**", async route => {
    const req = route.request()
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
    if (req.method() !== "POST" || !req.url().endsWith("/commands"))
      return route.fulfill({ status: 404, headers })
    const id = req.url().split("/").at(-2)!
    const { action, requestId } = req.postDataJSON()
    commands.push({ id, action })
    if (id === second) await later
    const total = id === first ? 19 : -1
    const rollId = "batch-" + id
    const roll = { record: { total, meta: { kind: "initiative" }, visibility: "all" } }
    if (id === first)
      await send(gm, "roll", {
        id: rollId,
        characterId: id,
        originRequestId: requestId,
        roll,
      })
    await route.fulfill({
      headers,
      status: 201,
      json: { requestId, characterId: id, rollId, phase: "rolled", roll },
    })
  })
  const one = snapshot(first, 22)
  const two = snapshot(second, 16)
  await startLssMock(gm, "Мастер", {
    ...one,
    snapshot: { ...one.snapshot, initiative: 4 },
  })
  await send(gm, "character", { ...two, snapshot: { ...two.snapshot, initiative: -2 } })
  await send(gm, "roster", { characters: roster })
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("button", { name: "Добавить всех в REcombat" }).click()
  await expect.poll(() => participant(gm, second)).toMatchObject({ hp: 16 })
  await gm.evaluate(
    async ([tokenId, entry, id]) => {
      const { store } = await import("/src/store.ts")
      await store.bindLssToken(tokenId, entry)
      await store.dispatch({
        kind: "patch",
        id: "lss:" + id,
        patch: { rollMode: "disadvantage" },
      })
    },
    [token.id, roster[0], second] as const,
  )
  await player.evaluate(() => Object.assign(window, { __strictBroadcast: true }) && true)
  const firstCard = player.getByTestId("combatant-lss:" + first)
  const secondCard = player.getByTestId("combatant-lss:" + second)
  await expect(firstCard.getByLabel("Инициатива Гоблин", { exact: true })).toHaveValue("")
  await firstCard.getByLabel("Параметры Гоблин").click()
  await expect(firstCard.getByLabel("Бонус Гоблин")).toHaveValue("4")
  await expect(firstCard.getByLabel("Бонус Гоблин")).toBeDisabled()
  await firstCard.getByLabel("Параметры Гоблин").click()
  await buttons.click()
  await expect(buttons).toBeDisabled()
  await expect.poll(() => commands.length).toBe(2)
  await expect(firstCard.getByText("Инициатива из LSS · 19")).toBeVisible()
  await expect(
    firstCard.getByRole("button", { name: "Бросить инициативу Гоблин" }),
  ).toBeEnabled()
  await expect(secondCard.getByText("Ждём бросок из LSS…")).toBeVisible()
  finish()
  await expect(buttons).toBeEnabled()
  await send(gm, "roll", {
    id: "batch-" + second,
    characterId: second,
    roll: { record: { total: -1, visibility: "all", meta: { kind: "initiative" } } },
  })
  for (const page of [gm, player]) {
    await expect
      .poll(() => participant(page, first))
      .toMatchObject({ initiative: 19, initiativeSource: "lss" })
    await expect
      .poll(() => participant(page, second))
      .toMatchObject({ initiative: -1, initiativeSource: "lss" })
    await expect(rows(page).first()).toHaveAttribute(
      "data-testid",
      "combatant-lss:" + first,
    )
    expect((await read(page)).tokenProfiles[token.id]?.initiative).toBe(19)
  }
  expect(commands).toEqual(
    expect.arrayContaining([
      { id: first, action: { type: "initiative.roll", intent: "normal" } },
      { id: second, action: { type: "initiative.roll", intent: "disadvantage" } },
    ]),
  )
  expect(
    Object.keys(scene.metadata).filter(key => key.includes("lss-api-roll:batch-")),
  ).toHaveLength(2)
  await player.setViewportSize({ width: 400, height: 960 })
  await player
    .locator(".roster")
    .screenshot({ path: "test-results/recombat-initiative.png" })
  const input = firstCard.getByLabel("Инициатива Гоблин", { exact: true })
  await input.fill("8")
  await input.press("Enter")
  await expect.poll(() => participant(gm, first)).toMatchObject({ initiative: 8 })
  await expect(firstCard.getByText("Инициатива из LSS · 19")).toHaveCount(0)
  expect(commands).toHaveLength(2)
  expect(scene.errors).toEqual([])
  scene.assertAtomicWrites()
})

test("linked character opens the official LSS sheet in a modal by ID from the card and the token menu", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  scene.items = [token]
  const gm = await scene.page(context, "Мастер", "GM")
  await installModalHost(gm)
  const frames: string[] = []
  await context.route("https://longstoryshort.app/iframe/**", route => {
    frames.push(route.request().url())
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: "<main>Тестовый ответ листа</main>",
    })
  })
  await startLssMock(gm, "Мастер", snapshot(first, 22))
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("button", { name: "Добавить всех в REcombat" }).click()
  await expect.poll(() => participant(gm, first)).toMatchObject({ hp: 22 })
  const sheetUrl = "https://longstoryshort.app/iframe/characters/digital/" + first + "/"
  await gm.getByRole("button", { name: "Открыть лист LSS · Гоблин" }).click()
  const frame = await modalFrame(gm, "sheet")
  await expect(frame.locator("iframe")).toHaveAttribute("src", sheetUrl)
  await expect(
    frame.frameLocator("iframe").getByText("Тестовый ответ листа"),
  ).toBeVisible()
  await expect(frame.getByRole("link")).toHaveAttribute(
    "href",
    "https://longstoryshort.app/characters/digital/" + first + "/",
  )
  await expect(frame.locator("iframe")).toHaveAttribute(
    "sandbox",
    /allow-same-origin.*allow-scripts.*allow-forms/,
  )
  await frame.getByRole("button", { name: "Закрыть лист" }).click()
  await expect(gm.locator("iframe[data-obr-modal]")).toHaveCount(0)
  await gm.evaluate(
    async ([id, entry]) => (await import("/src/store.ts")).store.bindLssToken(id, entry),
    [token.id, roster[0]] as const,
  )
  await expect.poll(() => JSON.stringify(scene.items[0].metadata)).toContain(first)
  const before = scene.writes.length
  await gm.evaluate(async id => {
    const mock = (
      window as Window & {
        __obrMock: { clickContextMenu: (name: string, ids: string[]) => Promise<void> }
      }
    ).__obrMock
    await mock.clickContextMenu("com.toaldo27.recombat/token-sheet", [id])
  }, token.id)
  const secondFrame = await modalFrame(gm, "sheet")
  await expect(
    secondFrame.frameLocator("iframe").getByText("Тестовый ответ листа"),
  ).toBeVisible()
  expect(frames).toEqual([sheetUrl, sheetUrl])
  expect(scene.writes).toHaveLength(before)
  await gm.evaluate(
    async id => (await import("/src/store.ts")).store.unbindLssToken(id),
    token.id,
  )
  await expect(secondFrame.locator("iframe")).toHaveCount(0)
  await expect(secondFrame.getByRole("status")).toContainText("недоступен")
  expect(scene.errors).toEqual([])
})

test("condition sync between sheet, modal, player markers, timed sources and undo", async ({
  context,
}) => {
  test.setTimeout(75_000)
  const commands: unknown[] = []
  const ids = new Set(["prone", "unconscious"])
  let level = 2
  let version = 1
  let rejectRemoval = false
  const data = () => {
    const base = snapshot(first, 22, version)
    return {
      ...base,
      actions: ["condition.add", "condition.remove", "exhaustion.set"],
      snapshot: {
        ...base.snapshot,
        exhaustion: level,
        conditions: ["Слепота"],
        statuses: [
          ...[...ids].map(id => ({
            kind: "condition",
            id,
            locked: id === "prone" && ids.has("unconscious"),
            name: id,
            icon: "ignored",
          })),
          { kind: "effect", id: "blinded", name: "Эффект", icon: "ignored" },
        ],
      },
    }
  }
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization,content-type,accept",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  }
  await context.route("https://api.longstoryshort.app/**", async route => {
    const req = route.request()
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
    if (req.method() === "GET" && req.url().endsWith(first))
      return route.fulfill({ headers, json: data() })
    if (req.method() !== "POST" || !req.url().endsWith(first + "/commands"))
      return route.fulfill({ status: 404, headers })
    const { action, requestId } = req.postDataJSON()
    commands.push(action)
    if (action.type === "condition.remove" && rejectRemoval)
      return route.fulfill({
        headers,
        status: 201,
        json: { requestId, characterId: first, phase: "rejected", code: "unavailable" },
      })
    if (action.type === "condition.add") ids.add(action.condition)
    if (action.type === "condition.remove") ids.delete(action.condition)
    if (action.type === "exhaustion.set") level = action.value
    version++
    return route.fulfill({
      status: 201,
      headers,
      json: {
        requestId,
        characterId: first,
        phase: "saved",
        serverVersion: data().serverVersion,
      },
    })
  })
  const scene = new SharedScene("shared")
  scene.items = [structuredClone(token)]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок")
  await gm.setViewportSize({ width: 980, height: 940 })
  await installModalHost(gm)
  await startLssMock(gm, "Мастер", data())
  await player.evaluate(async () => {
    await import("/src/background.ts")
  })
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("button", { name: "Добавить всех в REcombat" }).click()
  const effects = async () => (await participant(player, first))?.conditions ?? []
  await expect
    .poll(async () => (await effects()).map(e => e.condition).sort())
    .toEqual(["exhaustion", "prone", "unconscious"])
  expect((await effects()).find(e => e.condition === "exhaustion")).toMatchObject({
    level: 2,
    lssId: first,
  })
  await gm.evaluate(
    async ([id, entry]) => (await import("/src/store.ts")).store.bindLssToken(id, entry),
    [token.id, roster[0]] as const,
  )
  await expect.poll(() => readTokenProfile(scene.items[0]).conditions?.length).toBe(3)
  const hasMarker = async (name: string) =>
    player.evaluate(
      name =>
        (window as MockWindow).__obrMock.local.some(
          item => item.name === "REcombat · condition-" + name,
        ),
      name,
    )
  await expect.poll(() => hasMarker("prone")).toBe(true)
  const card = gm.getByTestId("combatant-lss:" + first)
  await card.getByRole("button", { name: /^Состояния/ }).click()
  const modal = await modalFrame(gm, "conditions")
  const panel = modal.getByRole("region", { name: "Состояния Гоблин" })
  const choose = (name: string) =>
    modal.locator(".condition-grid").getByRole("button", { name }).click()
  await choose("Лежит ничком")
  await expect(panel.getByText(/Сначала снимите причину/)).toBeVisible()
  await expect(
    panel.getByRole("button", { name: "Снять Лежит ничком у Гоблин" }),
  ).toBeDisabled()
  await choose("Проклят")
  await expect(panel.getByText(/Только в REcombat/)).toBeVisible()
  await panel.getByRole("button", { name: "Добавить состояние" }).click()
  await expect.poll(() => hasMarker("cursed")).toBe(true)
  expect(commands).toEqual([])
  await choose("Отравлен")
  await panel.getByLabel("Указать срок").check()
  await panel.getByLabel("Раунды состояния Гоблин").fill("1")
  await panel.getByLabel("Источник состояния Гоблин").fill("Яд")
  await panel.getByRole("button", { name: "Добавить состояние" }).click()
  const poison = async () => (await effects()).filter(e => e.condition === "poisoned")
  await expect
    .poll(poison, { timeout: 10_000 })
    .toMatchObject([{ lssId: first, remaining: 1, source: "Яд" }])
  await expect.poll(() => hasMarker("poisoned")).toBe(true)
  await expect
    .poll(
      () =>
        readTokenProfile(scene.items[0]).conditions?.find(e => e.condition === "poisoned")
          ?.source,
    )
    .toBe("Яд")
  await choose("Отравлен")
  await gm
    .locator("iframe[data-obr-modal]")
    .screenshot({ path: "test-results/recombat-lss-conditions.png" })
  await panel.getByRole("button", { name: /Ещё один источник/ }).click()
  await panel.getByLabel("Источник состояния Гоблин").fill("Ловушка")
  await panel.getByRole("button", { name: "Добавить состояние" }).click()
  await expect.poll(poison).toHaveLength(2)
  await panel.getByRole("button", { name: /Снять Отравлен · Ловушка/ }).click()
  await expect.poll(poison).toHaveLength(1)
  expect(commands).toEqual([{ type: "condition.add", condition: "poisoned" }])
  await gm.evaluate(async () => {
    const { store } = await import("/src/store.ts")
    await store.startCombat()
    await store.advance(1)
  })
  await expect.poll(() => hasMarker("poisoned")).toBe(false)
  expect(commands.at(-1)).toEqual({ type: "condition.remove", condition: "poisoned" })
  await gm.evaluate(async () => (await import("/src/store.ts")).store.advance(-1))
  await expect.poll(poison).toMatchObject([{ source: "Яд", remaining: 1 }])
  expect(commands.at(-1)).toEqual({ type: "condition.add", condition: "poisoned" })
  expect(commands).toHaveLength(3)
  rejectRemoval = true
  await expect(
    gm.evaluate(async () => (await import("/src/store.ts")).store.advance(1)),
  ).rejects.toThrow(/Ход сохранён/)
  await expect.poll(poison).toMatchObject([{ awaitingRemoval: true }])
  await expect(panel.getByText(/Ожидает снятия/).first()).toBeVisible()
  rejectRemoval = false
  await panel.getByRole("button", { name: /Снять Отравлен · Яд/ }).click()
  await expect.poll(poison).toHaveLength(0)
  await choose("Истощение")
  await panel.getByLabel("Уровень истощения Гоблин").selectOption("4")
  await panel.getByRole("button", { name: "Сохранить изменения" }).click()
  await expect
    .poll(async () => (await effects()).find(e => e.condition === "exhaustion")?.level)
    .toBe(4)
  await panel.getByRole("button", { name: "Снять Истощение у Гоблин" }).click()
  await expect
    .poll(async () => (await effects()).some(e => e.condition === "exhaustion"))
    .toBe(false)
  expect(commands.slice(-2)).toEqual([
    { type: "exhaustion.set", value: 4 },
    { type: "exhaustion.set", value: 0 },
  ])
  const stale = data()
  ids.clear()
  ids.add("stunned")
  version++
  await send(gm, "character", data())
  await expect.poll(() => hasMarker("stunned")).toBe(true)
  await send(gm, "character", stale)
  await expect.poll(() => hasMarker("prone")).toBe(false)
  expect((await effects()).map(e => e.condition).sort()).toEqual(["cursed", "stunned"])
  expect(commands).toHaveLength(7)
  // The player asks the GM's background to write through the same token.
  const stunned = (await effects()).find(e => e.condition === "stunned")!
  await player.evaluate(
    async ([tokenId, id]) => {
      const { store } = await import("/src/store.ts")
      await store.removeCondition({ tokenId }, id)
    },
    [token.id, stunned.id] as const,
  )
  await expect.poll(() => hasMarker("stunned")).toBe(false)
  await expect(panel.getByText("Оглушён", { exact: true })).toHaveCount(0)
  expect(commands.slice(7)).toEqual([{ type: "condition.remove", condition: "stunned" }])
  await gm.evaluate(async () => {
    const { store } = await import("/src/store.ts")
    await store.dispatch({ kind: "settings", patch: { playerEdit: "own" } })
  })
  await expect.poll(async () => (await read(player)).settings.playerEdit).toBe("own")
  await expect(
    player.evaluate(async tokenId => {
      const { store } = await import("/src/store.ts")
      await store.addCondition(
        { tokenId },
        { condition: "stunned", duration: null, source: "", timing: "round" },
      )
    }, token.id),
  ).rejects.toThrow(/только свои/)
  expect(commands).toHaveLength(8)
})

test("compact players receive their invite and can copy it using an iframe fallback", async ({
  context,
}) => {
  const scene = new SharedScene()
  const gm = await scene.page(context, "gm", "GM")
  const player = await scene.page(context, "player")
  await expect(player.locator(".tracker.compact")).toBeVisible()
  await startLssMock(gm, "gm", snapshot(first, 22))
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("checkbox", { name: /Показывать код игрокам/ }).check()
  await expect(player.getByText("ABC123", { exact: true })).toBeVisible()
  await player.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
      configurable: true,
    })
    document.execCommand = () => true
  })
  await player.getByRole("button", { name: "Копировать код LSS" }).click()
  await expect(player.locator(".lss-code [role=status]")).toHaveText("Скопировано")
})

test("compact players bind their assigned sheet and apply LSS health changes to another player's character", async ({
  context,
}) => {
  const statusIds = new Set<string>()
  const actions = [
    "health.damage",
    "health.heal",
    "initiative.roll",
    "condition.add",
    "condition.remove",
  ]
  const stateAt = (hp: number, version: number) => {
    const base = snapshot(first, hp, version)
    return {
      ...base,
      actions,
      snapshot: {
        ...base.snapshot,
        statuses: [...statusIds].map(id => ({ kind: "condition", id, locked: false })),
      },
    }
  }
  let latest = stateAt(22, 1)
  const commands: string[] = []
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
    if (req.method() === "POST" && req.url().endsWith(first + "/commands")) {
      const { requestId, action } = req.postDataJSON()
      commands.push(action.type)
      if (action.type === "initiative.roll")
        return route.fulfill({
          headers,
          status: 201,
          json: {
            requestId,
            characterId: first,
            phase: "rolled",
            rollId: "player-roll",
            roll: { record: { total: 18 } },
          },
        })
      if (action.type === "condition.add") statusIds.add(action.condition)
      if (action.type === "condition.remove") statusIds.delete(action.condition)
      latest = stateAt(
        action.type === "health.damage"
          ? 20
          : action.type === "health.heal"
            ? 23
            : latest.snapshot.hp.current,
        commands.length + 1,
      )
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
    return route.fulfill({ status: 404, headers })
  })
  const scene = new SharedScene()
  scene.items = [{ ...token, createdUserId: "player", id: "own-token" }]
  const gm = await scene.page(context, "gm", "GM")
  const player = await scene.page(context, "player")
  const other = await scene.page(context, "other")
  await startLssMock(gm, "gm", latest)
  await send(gm, "roster", { characters: roster.slice(0, 1) })
  await gm.locator(".lss-connection summary").click()
  await gm.getByRole("button", { name: "Добавить всех в REcombat" }).click()
  await expect.poll(() => participant(player, first)).toMatchObject({ hp: 22 })
  await gm.getByLabel("Владелец персонажа").selectOption("player")
  // The client's scene epoch is local and can differ from the GM's.
  await player.evaluate(async () => {
    const mock = (
      window as unknown as { __obrMock: { setReady: (value: boolean) => void } }
    ).__obrMock
    mock.setReady(false)
    mock.setReady(true)
  })
  await expect.poll(async () => (await read(player)).ready).toBe(true)
  expect((await read(player)).sceneKey).not.toBe((await read(gm)).sceneKey)
  await scene.page(context, "aaa-inactive-gm", "GM")
  await player.evaluate(
    () => ((window as MockWindow).__obrMock.selection = ["own-token"]),
  )
  await expect(
    other.getByRole("button", { name: "Привязать лист к выбранному токену" }),
  ).toHaveCount(0)
  await expect(
    player.getByRole("button", { name: "Привязать лист к выбранному токену" }),
  ).toBeVisible()
  await installModalHost(player)
  await player.evaluate(async () => {
    await import("/src/background.ts")
  })
  const playerPicker = await open(player, "own-token")
  await expect(playerPicker.getByRole("radio")).toHaveCount(1)
  await playerPicker.getByRole("radio").check()
  await playerPicker.getByRole("button", { name: "Привязать токен", exact: true }).click()
  await expect(player.locator("iframe[data-obr-modal]")).toHaveCount(0)
  await expect
    .poll(() => participant(gm, first))
    .toMatchObject({ tokenId: "own-token", assignedOwnerId: "player" })
  await other.getByLabel("Количество ХП").fill("6")
  await other.getByRole("button", { name: "Урон", exact: true }).click()
  await expect.poll(() => participant(gm, first)).toMatchObject({ hp: 20, tempHp: 0 })
  await other.getByLabel("Количество ХП").fill("3")
  await other.getByRole("button", { name: "Лечение", exact: true }).click()
  await expect.poll(() => participant(player, first)).toMatchObject({ hp: 23 })
  await player
    .getByRole("button", { name: "Бросить инициативу Гоблин", exact: true })
    .click()
  await expect.poll(() => participant(gm, first)).toMatchObject({ initiative: 18 })
  await other.evaluate(
    async id =>
      (await import("/src/store.ts")).store.addCondition(
        { id: "lss:" + id },
        { condition: "poisoned", source: "", duration: null, timing: "round" },
      ),
    first,
  )
  await expect
    .poll(
      async () => (await participant(player, first))?.conditions?.map(e => e.condition),
    )
    .toContain("poisoned")
  const poison = (await participant(player, first))?.conditions?.find(
    e => e.condition === "poisoned",
  )
  await other.evaluate(
    async ({ id, effect }) =>
      (await import("/src/store.ts")).store.removeCondition({ id: "lss:" + id }, effect),
    { id: first, effect: poison!.id },
  )
  await expect
    .poll(
      async () =>
        (await participant(player, first))?.conditions?.some(
          e => e.condition === "poisoned",
        ) ?? false,
    )
    .toBe(false)
  expect(commands).toEqual([
    "health.damage",
    "health.heal",
    "initiative.roll",
    "condition.add",
    "condition.remove",
  ])
  expect(scene.errors).toEqual([])
})
