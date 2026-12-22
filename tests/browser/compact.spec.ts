import { expect, test, type Page } from "@playwright/test"
import type { Image } from "@owlbear-rodeo/sdk"
import { SharedScene, add, edit, type MockWindow } from "./room"
import { installModalHost, modalFrame } from "./modal-host"

const wolf: Image = {
  id: "prepared-wolf",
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
  lastModified: "2026-11-16T00:00:00.000Z",
  image: {
    width: 150,
    height: 150,
    mime: "image/png",
    url: "./icon.svg",
  },
  grid: { dpi: 150, offset: { x: 0, y: 0 } },
}

function token(id: string, name: string, owner: string, initiative: number): Image {
  return {
    ...wolf,
    id,
    name,
    createdUserId: owner,
    metadata: {
      "com.toaldo27.recombat/token": {
        schema: 1,
        name,
        initiative,
        faction: owner === "Мастер" ? "npc" : "pc",
        hp: 30,
        maxHp: 40,
        tempHp: 5,
        ac: 16,
        bonus: 0,
      },
    },
  }
}

const row = (p: Page, name: string) => p.locator(".row-info").filter({ hasText: name })
const overlays = (p: Page, id: string) =>
  p.evaluate(
    tokenId =>
      (window as MockWindow).__obrMock.local
        .filter(i => i.attachedTo === tokenId)
        .map(i => i.name),
    id,
  )

test("legacy scenes migrate to the only compact mode, preserve the current turn, and restrict removal", async ({
  context,
}) => {
  const scene = new SharedScene("shared")
  const gm = await scene.page(context, "gm", "GM")
  const player = await scene.page(context, "player")
  for (const p of [gm, player]) await expect(p.locator(".tracker.compact")).toBeVisible()
  expect(scene.writes).toEqual([])
  await add(gm, "First")
  await add(gm, "Second")
  await expect(player.locator(".compact-row")).toHaveCount(2)
  await gm.getByRole("button", { name: /Начать бой/ }).click()
  const turn = await gm.evaluate(
    async () => (await import("/src/store.ts")).store.getSnapshot().turn,
  )
  await gm.locator(".room-trigger").click()
  await expect(gm.locator(".room-dialog")).toBeVisible()
  await expect(gm.locator(".room-dialog button.primary")).toHaveCount(0)
  await gm.locator(".room-dialog form button").click()
  const writes = scene.writes.length
  await Promise.all([gm.reload(), player.reload()])
  for (const p of [gm, player]) await expect(p.locator(".compact-row")).toHaveCount(2)
  await expect
    .poll(() =>
      gm.evaluate(async () => (await import("/src/store.ts")).store.getSnapshot().turn),
    )
    .toEqual(turn)
  expect(scene.writes).toHaveLength(writes)
  await player.locator(".compact-check").first().check()
  await expect(player.locator(".damage-panel")).toBeVisible()
  await expect(player.locator(".roster-selection button")).toHaveCount(0)
  const denied = await player.evaluate(async () => {
    const { store } = await import("/src/store.ts")
    const ids = store.getSnapshot().combatants.map(c => c.id)
    return Promise.all(
      [
        store.dispatch({ kind: "remove", id: ids[0] }),
        store.dispatch({ kind: "removeMany", ids }),
      ].map(p =>
        p.then(
          () => false,
          () => true,
        ),
      ),
    )
  })
  expect(denied).toEqual([true, true])
  await expect(gm.locator(".compact-row")).toHaveCount(2)
  expect(scene.writes).toHaveLength(writes)
  await gm.locator(".compact-check").first().check()
  await gm.locator(".roster-selection > button").click()
  await gm.locator(".roster-selection .confirm button").first().click()
  await expect(player.locator(".compact-row")).toHaveCount(1)
  await expect(gm.locator(".compact-row")).toHaveCount(1)
  expect(scene.errors).toEqual([])
})

test("the unknown portrait covers missing and broken images and yields to the real token", async ({
  context,
}) => {
  const scene = new SharedScene()
  const hero = token("hero", "Эйра", "Лена", 19)
  scene.items = [hero]
  await context.route("**/missing-portrait.webp", route => route.fulfill({ status: 404 }))
  const gm = await scene.page(context, "Мастер", "GM")
  const viewer = await scene.page(context, "Лена")
  await add(gm, "Странник")
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["hero"]
  })
  await gm.getByRole("button", { name: /Выделенные токены/ }).click()
  await expect(gm.locator(".compact-row")).toHaveCount(2)
  for (const p of [gm, viewer]) {
    const stranger = row(p, "Странник")
    await stranger.click()
    await expect(stranger.locator(".portrait img")).toHaveAttribute(
      "src",
      /unknown-portrait\.webp/,
    )
    const portrait = p.locator(".focus-card .portrait img")
    await expect(portrait).toHaveAttribute("src", /unknown-portrait\.webp/)
    await expect
      .poll(() => portrait.evaluate(img => (img as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0)
    await row(p, "Эйра").click()
    await expect(portrait).toHaveAttribute("src", "./icon.svg")
  }
  const writes = scene.writes.length
  const refresh = (url: string) =>
    viewer.evaluate(
      items => {
        const mock = (window as MockWindow).__obrMock
        mock.receiveItems(items)
      },
      [{ ...hero, image: { ...hero.image, url } }],
    )
  const images = viewer
    .locator(".compact-rows .row-info, .focus-card")
    .filter({ hasText: "Эйра" })
    .locator(".portrait img")
  await refresh("./missing-portrait.webp")
  await expect(images).toHaveCount(2)
  for (const img of await images.all())
    await expect(img).toHaveAttribute("src", /unknown-portrait\.webp/)
  await refresh("./icon.svg")
  for (const img of await images.all())
    await expect(img).toHaveAttribute("src", "./icon.svg")
  expect(scene.writes).toHaveLength(writes)
  expect(scene.errors).toEqual([])
})

test("hidden HP glows below 10% and returns to green at 10% without exposing values", async ({
  context,
}) => {
  const scene = new SharedScene()
  const name = "Костяной король"
  scene.items = [token("boss", name, "Мастер", 17)]
  const gm = await scene.page(context, "Мастер", "GM")
  const viewer = await scene.page(context, "Игрок")
  await viewer.evaluate(async () => {
    await import("/src/background.ts")
  })
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["boss"]
  })
  await gm.getByRole("button", { name: /Выделенные токены/ }).click()
  await expect(gm.locator(".compact-row")).toHaveCount(1)
  await gm.getByRole("button", { name: "Скрыть ХП и КЗ · Костяной король" }).click()
  const bar = row(viewer, name).locator(".health-line i")
  const map = async () => (await overlays(viewer, "boss")).sort()
  const masked = ["REcombat · hp-fill", "REcombat · hp-track"]
  await expect.poll(map).toEqual(masked)
  // Damage first absorbs 5 temporary HP, then takes the boss from 30 to 3 of 40.
  await gm.getByLabel("Количество ХП").fill("32")
  await gm.getByRole("button", { name: "Урон", exact: true }).click()
  await expect(row(gm, name)).toContainText("3/40")
  await expect(row(viewer, name)).not.toContainText("3/40")
  await expect(bar).toHaveCSS("background-color", "rgb(239, 73, 64)")
  await expect(viewer.locator(".focus-card .health-line.critical")).toBeVisible()
  await expect.poll(map).toEqual(["REcombat · critical-glow", ...masked])
  await gm.getByLabel("Количество ХП").fill("1")
  await gm.getByRole("button", { name: "Лечение", exact: true }).click()
  await expect(row(gm, name)).toContainText("4/40")
  await expect(bar).toHaveCSS("background-color", "rgb(144, 199, 162)")
  await expect(viewer.locator(".focus-card .health-line.critical")).toHaveCount(0)
  await expect.poll(map).toEqual(masked)
  expect(scene.errors).toEqual([])
})

test("GM compact view, owner exception, shared estimates and masked token overlays stay in sync", async ({
  context,
}) => {
  const scene = new SharedScene()
  scene.items = [
    token("hero", "Эйра", "Лена", 19),
    token("boss", "Костяной король", "Мастер", 17),
  ]
  const gm = await scene.page(context, "Мастер", "GM")
  const owner = await scene.page(context, "Лена")
  const other = await scene.page(context, "Мирон")
  for (const p of [owner, other])
    await p.evaluate(async () => {
      await import("/src/background.ts")
    })
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["hero", "boss"]
  })
  await gm.getByRole("button", { name: /Выделенные токены/ }).click()
  await expect(gm.locator(".compact-row")).toHaveCount(2)
  await gm.getByRole("button", { name: "Скрыть ХП и КЗ · Эйра" }).click()
  await gm.getByRole("button", { name: "Скрыть ХП и КЗ · Костяной король" }).click()
  await expect(row(owner, "Эйра")).toContainText("30/40 +5")
  await expect(owner.locator(".row-visibility,.hide-switch")).toHaveCount(0)
  await expect(row(other, "Эйра")).not.toContainText("30/40")
  await expect(row(owner, "Костяной король").locator(".armor-icon")).toHaveCount(0)
  await gm.getByRole("button", { name: "Игроки и режим боя" }).click()
  await expect(gm.locator(".room-users .room-user:visible")).toHaveCount(3)
  await gm.getByRole("button", { name: "Закрыть", exact: true }).click()
  await expect.poll(() => overlays(owner, "hero")).toContain("REcombat · hp-value")
  await expect
    .poll(() => overlays(other, "hero"))
    .toEqual(["REcombat · hp-track", "REcombat · hp-fill"])
  for (const p of [gm, owner, other]) await row(p, "Костяной король").click()
  await expect(owner.locator(".focus-card")).not.toContainText("30")
  await expect(
    owner.locator(".add-manual,.row-visibility,.turn-controls,.edit-choice"),
  ).toHaveCount(0)
  await owner.getByLabel("Оценка ХП", { exact: true }).fill("25")
  await owner.getByLabel("Оценка ХП", { exact: true }).press("Enter")
  await owner.getByLabel("Оценка КЗ", { exact: true }).fill("14")
  await owner.getByLabel("Оценка КЗ", { exact: true }).press("Enter")
  await expect(other.getByLabel("Оценка ХП", { exact: true })).toHaveValue("25")
  await expect(other.getByLabel("Оценка КЗ", { exact: true })).toHaveValue("14")
  await expect(row(other, "Костяной король").locator(".estimate-value")).toHaveCount(2)
  await expect
    .poll(() => overlays(other, "boss"))
    .toEqual(
      expect.arrayContaining(["REcombat · hp-estimate", "REcombat · shield-estimate"]),
    )
  await expect(gm.locator(".estimate-value,.personal-fields")).toHaveCount(0)
  await expect(row(gm, "Костяной король")).toContainText("30/40")
  await other.reload()
  await other.evaluate(async () => {
    await import("/src/background.ts")
  })
  await row(other, "Костяной король").click()
  await expect(other.getByLabel("Оценка ХП", { exact: true })).toHaveValue("25")
  await other.getByLabel("Оценка КЗ", { exact: true }).fill("12")
  await other.getByLabel("Оценка КЗ", { exact: true }).press("Enter")
  await expect(owner.getByLabel("Оценка КЗ", { exact: true })).toHaveValue("12")
  await gm.getByLabel("Количество ХП").fill("15")
  await gm.getByRole("button", { name: "Урон", exact: true }).click()
  await expect(row(gm, "Костяной король")).toContainText("20/40")
  await expect(row(gm, "Костяной король")).not.toContainText("+5")
  await expect(row(owner, "Костяной король").locator(".health-line i")).toHaveAttribute(
    "style",
    /50%/,
  )
  await expect(owner.getByLabel("Оценка ХП", { exact: true })).toHaveValue("25")
  await gm.getByLabel("Количество ХП").fill("3")
  await gm.getByRole("button", { name: "Лечение", exact: true }).click()
  await expect(row(gm, "Костяной король")).toContainText("23/40")
  await gm.getByRole("switch", { name: "Скрыть ХП и КЗ от игроков" }).click()
  await expect(row(other, "Костяной король")).toContainText("23/40")
  await expect.poll(() => overlays(owner, "boss")).toContain("REcombat · shield-value")
  await expect(owner.getByLabel("Оценка ХП", { exact: true })).toHaveCount(0)
  const blocked = await owner.evaluate(async () => {
    const { store } = await import("/src/store.ts")
    return Promise.all(
      [
        store.addManual("Пират"),
        store.dispatch({ kind: "patch", id: "token:hero", patch: { hp: 25 } }),
        store.startCombat(),
      ].map(action =>
        action.then(
          () => false,
          () => true,
        ),
      ),
    )
  })
  expect(blocked).toEqual([true, true, true])
  await other.evaluate(() => (window as MockWindow).__obrMock.setPlayerRole("GM"))
  await expect(row(other, "Эйра")).toContainText("30/40")
  await expect(other.locator(".edit-choice")).toBeVisible()
  await other.evaluate(() => (window as MockWindow).__obrMock.setPlayerRole("PLAYER"))
  await expect(row(other, "Эйра")).not.toContainText("30/40")
  await expect(other.locator(".edit-choice")).toHaveCount(0)
  await gm.reload()
  await expect(gm.locator(".compact-rows .row-info")).toHaveCount(2)
  await expect(gm.getByRole("button", { name: "Показать ХП и КЗ · Эйра" })).toBeVisible()
  await expect(row(other, "Эйра").locator(".health-line i")).toHaveAttribute(
    "style",
    /75%/,
  )
  await expect(row(other, "Эйра")).not.toContainText("30/40")
  await expect(row(owner, "Эйра")).toContainText("30/40")
  for (const player of [other, owner]) {
    await expect(player.locator(".row-visibility,.hide-switch")).toHaveCount(0)
    await expect(player.locator(".add-panel")).toHaveCount(0)
  }
  await expect
    .poll(() => overlays(other, "hero"))
    .toEqual(["REcombat · hp-track", "REcombat · hp-fill"])
  await gm
    .locator(".compact-row")
    .filter({ has: gm.locator(".row-info").filter({ hasText: "Эйра" }) })
    .locator(".row-visibility")
    .click()
  await expect(row(other, "Эйра")).toContainText("30/40")
  await expect.poll(() => overlays(other, "hero")).toContain("REcombat · shield-value")
  expect(scene.errors).toEqual([])
})

test("compact editor, group selection and stable turns", async ({ context }) => {
  const scene = new SharedScene("shared")
  scene.items = [
    token("hero", "Эйра", "Лена", 19),
    token("boss", "Король " + "ОченьДлинноеИмя".repeat(7), "Мастер", 17),
  ]
  const gm = await scene.page(context, "Мастер", "GM")
  await gm.evaluate(() => {
    const mock = (window as MockWindow).__obrMock
    mock.selection = ["hero", "boss"]
  })
  await gm.getByRole("button", { name: /Выделенные токены/ }).click()
  await gm.getByRole("button", { name: "Редактировать Эйра" }).click()
  await edit(gm, "Инициатива Эйра", "20")
  await gm.getByRole("button", { name: "← К карточке" }).click()
  await expect(row(gm, "Эйра")).toContainText("20")
  await gm.getByRole("button", { name: /Начать бой/ }).click()
  const next = gm.getByRole("button", { name: /Следующий ход/ })
  for (const width of [520, 400, 320, 300]) {
    await gm.setViewportSize({ width, height: 680 })
    const before = await next.boundingBox()
    for (let i = 0; i < 2; i++) {
      await next.click()
      await expect(gm.locator(".sync")).toHaveText("● Сохранено")
      expect(await next.boundingBox()).toEqual(before)
      expect(
        await gm
          .locator(".tracker-content,.compact-rows")
          .evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1)),
      ).toBe(true)
    }
  }
  const all = gm.getByLabel("Выбрать всех", { exact: true })
  const position = await all.boundingBox()
  await all.check()
  expect(await all.boundingBox()).toEqual(position)
  await expect(gm.locator(".compact-check:checked")).toHaveCount(2)
  await expect(gm.locator(".quick-health")).toHaveCount(0)
  await gm.getByLabel("Урон", { exact: true }).fill("8")
  await gm.getByRole("button", { name: "По отметкам (2)" }).click()
  await expect(row(gm, "Эйра")).toContainText("27/40")
  await expect(row(gm, "Король")).toContainText("27/40")
  await gm.getByRole("button", { name: "Убрать из боя", exact: true }).click()
  await gm.getByRole("button", { name: "Отмена", exact: true }).click()
  await expect(gm.locator(".compact-row")).toHaveCount(2)
  expect(scene.errors).toEqual([])
})

test("compact players can damage and heal checked foreign characters without seeing hidden stats", async ({
  context,
}) => {
  const scene = new SharedScene()
  scene.items = [token("first", "First", "gm", 19), token("second", "Second", "gm", 17)]
  const gm = await scene.page(context, "gm", "GM")
  const player = await scene.page(context, "player")
  await gm.evaluate(
    () => ((window as MockWindow).__obrMock.selection = ["first", "second"]),
  )
  await gm.locator(".add-buttons button").first().click()
  await expect(player.locator(".compact-check")).toHaveCount(2)
  await gm.getByRole("button", { name: "Скрыть ХП и КЗ · First" }).click()
  await row(gm, "First").click()
  await gm.getByLabel("Владелец персонажа").selectOption("player")
  await expect(row(player, "First")).toContainText("30/40")
  await gm.getByLabel("Владелец персонажа").selectOption("")
  await expect(row(player, "First")).not.toContainText("30/40")
  await player.locator(".compact-check").nth(0).check()
  await player.locator(".compact-check").nth(1).check()
  await player.getByLabel("Урон", { exact: true }).fill("8")
  await player.locator(".damage-panel button").first().click()
  await expect(row(gm, "First")).toContainText("27/40")
  await expect(row(gm, "Second")).toContainText("27/40")
  await player.getByLabel("Урон", { exact: true }).fill("2")
  await player.getByRole("button", { name: /Лечить выбранных/ }).click()
  await expect(row(gm, "First")).toContainText("29/40")
  await expect(row(gm, "Second")).toContainText("29/40")
  await expect(player.locator(".row-visibility,.hide-switch,.edit-choice")).toHaveCount(0)
  await expect(row(player, "First")).not.toContainText("29/40")
  expect(scene.errors).toEqual([])
})

test("initiative header aligns with distinct numeric badges and GM can reverse order", async ({
  context,
}) => {
  const scene = new SharedScene()
  scene.items = [
    token("fast", "Fast", "gm", 20),
    token("normal", "Normal", "gm", 12),
    token("slow", "Slow", "gm", 4),
    token("unknown", "Unknown", "gm", 1),
  ]
  const gm = await scene.page(context, "gm", "GM")
  const player = await scene.page(context, "player")
  await gm.evaluate(
    () =>
      ((window as MockWindow).__obrMock.selection = [
        "fast",
        "normal",
        "slow",
        "unknown",
      ]),
  )
  await gm.locator(".add-buttons button").first().click()
  await gm.evaluate(async () =>
    (await import("/src/store.ts")).store.dispatch({
      kind: "patch",
      id: "token:unknown",
      patch: { initiative: null },
    }),
  )
  const gmRows = gm.locator(".row-initiative")
  const playerRows = player.locator(".row-initiative")
  await expect(gmRows).toHaveText(["20", "12", "4", "—"])
  await expect(playerRows).toHaveText(["20", "12", "4", "—"])
  await expect(gmRows.nth(0)).toHaveAttribute("data-tier", "high")
  await expect(gmRows.nth(1)).toHaveAttribute("data-tier", "middle")
  await expect(gmRows.nth(2)).toHaveAttribute("data-tier", "low")
  await expect(gmRows.nth(3)).toHaveAttribute("data-tier", "unrolled")
  const sort = gm.locator("button.initiative-sort")
  await expect(sort).toHaveText(/Иниц.↓/)
  await expect(player.locator("button.initiative-sort")).toHaveCount(0)
  await sort.click()
  await expect(gmRows).toHaveText(["4", "12", "20", "—"])
  await expect(playerRows).toHaveText(["4", "12", "20", "—"])
  await expect(sort).toHaveText(/Иниц.↑/)
  for (const width of [560, 520, 400, 320, 300]) {
    await gm.setViewportSize({ width, height: 720 })
    const head = await sort.boundingBox(),
      badge = await gmRows.first().boundingBox()
    expect(
      head && badge && Math.abs(head.x + head.width / 2 - badge.x - badge.width / 2),
    ).toBeLessThan(3)
    expect(
      await gm
        .locator(".compact-head,.compact-rows,.tracker-content")
        .evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1)),
    ).toBe(true)
  }
  expect(scene.errors).toEqual([])
})

test("players roll owned initiative, manage visible conditions and unconsciousness follows HP", async ({
  context,
}) => {
  const scene = new SharedScene()
  scene.items = [token("own", "Hero", "player", 10), token("npc", "Enemy", "gm", 12)]
  const gm = await scene.page(context, "gm", "GM")
  const player = await scene.page(context, "player")
  await gm.evaluate(() => ((window as MockWindow).__obrMock.selection = ["own", "npc"]))
  await gm.locator(".add-buttons button").first().click()
  await expect(player.locator(".compact-row")).toHaveCount(2)
  await row(player, "Hero").click()
  await expect(
    player.getByRole("button", { name: "Бросить инициативу Hero", exact: true }),
  ).toBeVisible()
  await expect(
    player.getByRole("button", { name: "Бросить инициативу своим", exact: true }),
  ).toBeVisible()
  await player
    .getByRole("button", { name: "Бросить инициативу своим", exact: true })
    .click()
  await expect
    .poll(() =>
      player.evaluate(
        async () =>
          (await import("/src/store.ts")).store
            .getSnapshot()
            .combatants.find(c => c.id === "token:own")?.lastRoll?.total,
      ),
    )
    .toBeGreaterThan(0)
  await row(player, "Enemy").click()
  await expect(
    player.getByRole("button", { name: "Бросить инициативу Enemy", exact: true }),
  ).toHaveCount(0)
  await expect(
    gm.getByRole("button", { name: "Бросить инициативу всем", exact: true }),
  ).toBeVisible()
  await row(gm, "Enemy").click()
  await expect(
    gm.getByRole("button", { name: "Бросить инициативу Enemy", exact: true }),
  ).toBeVisible()
  await gm
    .locator(".compact-row")
    .filter({ hasText: "Enemy" })
    .locator(".row-visibility")
    .click()
  await installModalHost(player)
  await player
    .locator(".focus-card")
    .getByRole("button", { name: /^Состояния/ })
    .click()
  const modal = await modalFrame(player, "conditions")
  await modal.getByRole("button", { name: "Отравлен", exact: true }).click()
  await modal.getByRole("button", { name: "Добавить состояние", exact: true }).click()
  await expect
    .poll(() =>
      player.evaluate(
        async () =>
          (await import("/src/store.ts")).store
            .getSnapshot()
            .combatants.find(c => c.id === "token:npc")
            ?.conditions?.map(c => c.condition),
      ),
    )
    .toContain("poisoned")
  await modal.getByRole("button", { name: "Закрыть окно состояний" }).click()
  const result = await player.evaluate(async () => {
    const { store } = await import("/src/store.ts")
    await store.dispatch({ kind: "hp", id: "token:npc", delta: -100 })
    return store.getSnapshot().combatants.find(c => c.id === "token:npc")
  })
  expect(result?.hp).toBe(0)
  expect(result?.conditions?.map(c => c.condition)).toEqual(
    expect.arrayContaining(["unconscious", "poisoned"]),
  )
  await expect(row(gm, "Enemy").locator(".row-unconscious")).toHaveText("Без сознания")
  await expect(row(player, "Enemy").locator(".row-unconscious")).toHaveText(
    "Без сознания",
  )
  await player.getByLabel("Количество ХП").fill("3")
  await player.getByRole("button", { name: "Лечение", exact: true }).click()
  await expect(row(gm, "Enemy").locator(".row-unconscious")).toHaveCount(0)
  const healed = await gm.evaluate(async () =>
    (await import("/src/store.ts")).store
      .getSnapshot()
      .combatants.find(c => c.id === "token:npc"),
  )
  expect(healed?.hp).toBe(3)
  expect(healed?.conditions?.map(c => c.condition)).toEqual(["poisoned"])
  expect(scene.errors).toEqual([])
})
