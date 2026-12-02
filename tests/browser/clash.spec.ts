import { expect, test, type Page } from "@playwright/test"
import type { Item, Path, Text } from "@owlbear-rodeo/sdk"
import { SharedScene, edit, type MockWindow } from "./room"

const prefix = "com.battle-system.clash/"
function token(id: string, name: string, initiative: number): Item {
  return {
    id,
    name,
    type: "IMAGE",
    layer: "CHARACTER",
    visible: true,
    locked: false,
    rotation: 0,
    scale: { x: 1, y: 1 },
    position: { x: 150 * initiative, y: 150 },
    zIndex: 1,
    createdUserId: "Игрок",
    lastModifiedUserId: "Игрок",
    lastModified: "now",
    metadata: {
      [prefix + "clash"]: true,
      [prefix + "clash_unitName"]: name,
      [prefix + "clash_initiative"]: String(initiative),
      [prefix + "clash_currentHP"]: "10",
      [prefix + "clash_maxHP"]: "20",
      [prefix + "clash_armorClass"]: "15",
    },
  }
}
async function badge(page: Page, kind: string, tokenId = "one") {
  return page.evaluate(
    ({ kind, tokenId }) =>
      (window as MockWindow).__obrMock.local.find(
        i => i.name === "REcombat · " + kind && i.attachedTo === tokenId,
      ),
    { kind, tokenId },
  )
}
test("Clash registers share edits, range paste and token badges with the panel closed", async ({
  context,
}) => {
  const scene = new SharedScene()
  const gm = await scene.page(context, "Ведущий", "GM", "/clash.html")
  const player = await scene.page(context, "Игрок", "PLAYER", "/clash.html")
  const map = await scene.page(context, "Ведущий", "GM", "/clash-background.html")
  await expect(gm.getByText(/Add to Clash!/)).toBeVisible()
  scene.items = [token("one", "Рыцарь", 18), token("two", "Маг", 10)]
  await Promise.all(
    [...scene.clients].map(p =>
      p.evaluate(
        items => (window as MockWindow).__obrMock.receiveItems(items),
        scene.items,
      ),
    ),
  )
  await expect(player.getByLabel("КЗ Рыцарь", { exact: true })).toHaveValue("15")
  await expect.poll(() => badge(map, "turn-mark")).toBeTruthy()
  await Promise.all([edit(gm, "ХП Рыцарь", "2"), edit(player, "КЗ Рыцарь", "0")])
  await expect(player.getByLabel("ХП Рыцарь", { exact: true })).toHaveValue("2")
  await expect(gm.getByLabel("КЗ Рыцарь", { exact: true })).toHaveValue("0")
  await expect
    .poll(async () => ((await badge(map, "hp-value")) as Text)?.text.plainText)
    .toBe("2/20")
  expect(await badge(map, "critical-glow")).toBeUndefined()
  const width = async () => ((await badge(map, "hp-fill")) as Path)?.commands[1][1]
  const before = await width()
  await edit(player, "ХП Рыцарь", "1")
  await expect.poll(() => badge(map, "critical-glow")).toBeTruthy()
  expect(await width()).toBeLessThan(before!)
  const start = player.getByLabel("ХП Рыцарь", { exact: true })
  const paste = (block: string) =>
    start.evaluate((el, text) => {
      const data = new DataTransfer()
      data.setData("text/plain", text)
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: data,
        }),
      )
    }, block)
  await paste("19\t20\t40\n10\t30\t41")
  await expect(player.getByRole("alert")).toContainText("от 0 до 40")
  await expect(gm.getByLabel("ХП Рыцарь", { exact: true })).toHaveValue("1")
  await paste("19\t20\t40\n10\t30\t0")
  await expect(gm.getByLabel("Максимум ХП Маг", { exact: true })).toHaveValue("30")
  await expect
    .poll(async () => ((await badge(map, "shield-value")) as Text)?.text.plainText)
    .toBe("40")
  await expect.poll(() => badge(map, "critical-glow")).toBeUndefined()
  expect(await width()).toBeGreaterThan(before!)
  await gm.close()
  await player.close()
  await map.evaluate(data => (window as MockWindow).__obrMock.receiveMetadata(data), {
    [prefix + "setting_turncounter"]: 1,
  })
  await expect.poll(() => badge(map, "turn-mark", "two")).toBeTruthy()
  expect(await badge(map, "turn-mark")).toBeUndefined()
  expect(scene.errors).toEqual([])
})

test("damage spends each target's temporary HP before base HP, including concurrent hits", async ({
  context,
}) => {
  const scene = new SharedScene()
  scene.items = [token("one", "Рыцарь", 18), token("two", "Маг", 10)]
  const gm = await scene.page(context, "Ведущий", "GM", "/clash.html")
  const player = await scene.page(context, "Игрок", "PLAYER", "/clash.html")
  const map = await scene.page(context, "Ведущий", "GM", "/clash-background.html")
  const cell = (label: string) => player.getByLabel(label, { exact: true })
  const mark = (page: Page, name: string) =>
    page.getByRole("checkbox", { name: "Отметить " + name + " для урона" })
  const select = async (ids: string[]) =>
    player.evaluate(ids => {
      const mock = (window as MockWindow).__obrMock
      mock.selection = ids
    }, ids)
  await expect(cell("Временные ХП Рыцарь")).toHaveValue("0")
  await edit(gm, "Временные ХП Рыцарь", "1000000")
  await expect(cell("Временные ХП Рыцарь")).toHaveValue("1000000")
  await edit(gm, "Временные ХП Рыцарь", "7")
  await expect
    .poll(async () => ((await badge(map, "hp-value")) as Text)?.text.plainText)
    .toBe("10/20 +7")
  await expect.poll(() => badge(map, "temp-hp-fill")).toBeTruthy()
  await mark(gm, "Рыцарь").check()
  await mark(gm, "Маг").check()
  await gm.getByLabel("Урон", { exact: true }).fill("3")
  await gm.getByRole("button", { name: "По отметкам (2)" }).click()
  await expect(cell("Временные ХП Рыцарь")).toHaveValue("4")
  await expect(cell("ХП Рыцарь")).toHaveValue("10")
  await expect(cell("ХП Маг")).toHaveValue("7")
  await mark(gm, "Маг").uncheck()
  await select(["one", "foreign"])
  await cell("Урон").fill("3")
  await player.getByRole("button", { name: "По выделению на карте" }).click()
  await expect(player.getByRole("alert")).toContainText("только участников CLASH")
  await select(["one"])
  await gm.getByLabel("Урон", { exact: true }).fill("5")
  await Promise.all([
    player.getByRole("button", { name: "По выделению на карте" }).click(),
    gm.getByRole("button", { name: "По отметкам (1)" }).click(),
  ])
  await expect(cell("ХП Рыцарь")).toHaveValue("6")
  await expect(cell("Временные ХП Рыцарь")).toHaveValue("0")
  await expect.poll(() => badge(map, "temp-hp-fill")).toBeUndefined()
  await cell("Урон").fill("50")
  await player.getByRole("button", { name: "По выделению на карте" }).click()
  await expect(cell("ХП Рыцарь")).toHaveValue("0")
  await expect(cell("ХП Маг")).toHaveValue("7")
  await expect(cell("Максимум ХП Рыцарь")).toHaveValue("20")
  await player.reload()
  await expect(cell("ХП Рыцарь")).toHaveValue("0")
  expect(scene.errors).toEqual([])
})

test("two Clash clients can apply signed HP changes to the same token concurrently", async ({
  context,
}) => {
  const scene = new SharedScene()
  scene.items = [token("one", "Рыцарь", 18)]
  const gm = await scene.page(context, "Ведущий", "GM", "/clash.html")
  const player = await scene.page(context, "Игрок", "PLAYER", "/clash.html")
  const map = await scene.page(context, "Ведущий", "GM", "/clash-background.html")
  await expect(gm.getByLabel("ХП Рыцарь", { exact: true })).toHaveValue("10")
  await expect(player.getByLabel("ХП Рыцарь", { exact: true })).toHaveValue("10")
  await Promise.all([edit(gm, "ХП Рыцарь", "−2"), edit(player, "ХП Рыцарь", "+3")])
  await expect(gm.getByLabel("ХП Рыцарь", { exact: true })).toHaveValue("11")
  await expect(player.getByLabel("ХП Рыцарь", { exact: true })).toHaveValue("11")
  await expect
    .poll(async () => ((await badge(map, "hp-value")) as Text)?.text.plainText)
    .toBe("11/20")
  await player.reload()
  await expect(player.getByLabel("ХП Рыцарь", { exact: true })).toHaveValue("11")
  expect(scene.errors).toEqual([])
})
