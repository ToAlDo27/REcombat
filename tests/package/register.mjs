import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { chromium, expect } from "@playwright/test"

const origin = "http://127.0.0.1:4896"
const root = path.resolve("dist")
const primary = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"))
const base = new URL(primary.action.popover, origin).pathname
const prefix = "com.battle-system.clash/"
const profile = "com.toaldo27.recombat/token"
const native = JSON.parse(await readFile(path.join(root, "clash/manifest.json"), "utf8"))
const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe"

// The action and the background load independently, using the SDK bundled in dist.
// Only the Owlbear parent is simulated. Reorder JSON keys like a remote storage layer.
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(key => [key, ordered(value[key])]),
  )
}
function token() {
  return {
    id: crypto.randomUUID(),
    name: "Манекен",
    type: "IMAGE",
    layer: "CHARACTER",
    visible: true,
    locked: false,
    position: { x: 75, y: 75 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    zIndex: 1,
    createdUserId: "gm",
    lastModifiedUserId: "gm",
    lastModified: "2026-01-01T00:00:00Z",
    image: {
      width: 150,
      height: 150,
      url: origin + base + "icon.svg",
      mime: "image/svg+xml",
    },
    grid: { dpi: 150, offset: { x: 75, y: 75 } },
    metadata: {},
  }
}
async function room(page, manifest, item) {
  const local = new Map(),
    scene = {},
    errors = []
  const state = {
    items: [item],
    local,
    errors,
    writes: 0,
    localReads: 0,
    tools: [],
    modes: [],
  }
  const ref =
    "?obrref=" + encodeURIComponent(Buffer.from(origin + " test-room").toString("base64"))
  const html =
    '<script>onmessage = async ({data, source, origin}) => { if (!data?.nonce) return; try { const reply = await window.sdkReply(data); source.postMessage({id: data.id + "_RESPONSE" + data.nonce, data: reply}, origin) } catch (e) { source.postMessage({id: data.id + "_ERROR" + data.nonce, data: e.message}, origin) } }</script>' +
    [
      ["action", manifest.action.popover],
      ["background", manifest.background_url],
    ]
      .map(
        ([name, url]) =>
          '<iframe name="' +
          name +
          '" src="' +
          url +
          ref +
          "\" onload=\"this.contentWindow.postMessage({id:'OBR_READY',data:{ref:'trial',userId:'gm'}}, location.origin)\"></iframe>",
      )
      .join("")
  async function emit(id, data) {
    await page.evaluate(
      ({ id, data }) => {
        for (const frame of document.querySelectorAll("iframe"))
          frame.contentWindow.postMessage({ id, data }, location.origin)
      },
      { id, data },
    )
  }
  state.sendItems = () => emit("OBR_SCENE_ITEMS_EVENT_CHANGE", { items: state.items })
  state.sendTool = (action, event) =>
    emit(`OBR_TOOL_MODE_EVENT_${action}`, {
      id: "com.toaldo27.recombat/condition-inspect-mode",
      context: { activeTool: "com.toaldo27.recombat/condition-inspect", metadata: {} },
      event,
    })
  const sendLocal = () =>
    emit("OBR_SCENE_LOCAL_EVENT_CHANGE", { items: [...local.values()] })
  page.on("pageerror", e => errors.push(e.message))
  await page.route("**/*", async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === "/test-room")
      return route.fulfill({ contentType: "text/html", body: html })
    if (!url.pathname.startsWith(base)) return route.abort()
    const file = path.resolve(root, url.pathname.slice(base.length) || "index.html")
    if (!file.startsWith(root + path.sep)) return route.abort()
    return route.fulfill({ path: file })
  })
  await page.exposeFunction("sdkReply", async ({ id, data }) => {
    const board = id.includes("_LOCAL_") ? [...local.values()] : state.items
    try {
      switch (id) {
        case "OBR_MODAL_OPEN":
          if (data.id === "com.toaldo27.recombat/conditions-window") {
            await page.evaluate(
              ({ modal, ref }) => {
                const frame = document.createElement("iframe")
                frame.name = "conditions-modal"
                frame.width = String(modal.width)
                frame.height = String(modal.height)
                frame.src =
                  modal.url + (modal.url.includes("?") ? "&" + ref.slice(1) : ref)
                frame.onload = () =>
                  frame.contentWindow.postMessage(
                    { id: "OBR_READY", data: { ref: "trial", userId: "gm" } },
                    location.origin,
                  )
                document.body.append(frame)
              },
              { modal: data, ref },
            )
          }
          return {}
        case "OBR_MODAL_CLOSE":
          if (data.id === "com.toaldo27.recombat/conditions-window")
            await page.evaluate(() =>
              document.querySelector('iframe[name="conditions-modal"]')?.remove(),
            )
          return {}
        case "OBR_SCENE_LOCAL_GET_ALL_ITEMS":
          state.localReads++
          return { items: board }
        case "OBR_VIEWPORT_GET_WIDTH":
          return { width: 360 }
        case "OBR_VIEWPORT_TRANSFORM_POINT":
        case "OBR_VIEWPORT_INVERSE_TRANSFORM_POINT":
          return { point: data.point }
        case "OBR_TOOL_CREATE":
          state.tools.push(data)
          return {}
        case "OBR_TOOL_MODE_CREATE":
          state.modes.push(data)
          return {}
        case "OBR_SCENE_ITEMS_UPDATE_ITEMS":
        case "OBR_SCENE_LOCAL_UPDATE_ITEMS":
          for (const patch of data.updates) {
            for (const key of ["createdUserId", "lastModified", "lastModifiedUserId"])
              assert.ok(!(key in patch), "read-only field in SDK update: " + key)
            const item = board.find(i => i.id === patch.id)
            assert.ok(item, "update of absent item")
            Object.assign(item, ordered(patch))
          }
          if (id.includes("_ITEMS_UPDATE_")) {
            assert.ok(++state.writes < 80, "continuous token mirror writes")
            await state.sendItems()
          } else await sendLocal()
          return {}
        case "OBR_SCENE_LOCAL_ADD_ITEMS":
          for (const item of data.items) local.set(item.id, ordered(item))
          await sendLocal()
          return {}
        case "OBR_SCENE_LOCAL_DELETE_ITEMS":
          for (const id of data.ids) local.delete(id)
          await sendLocal()
          return {}
        case "OBR_SCENE_SET_METADATA":
          Object.assign(scene, ordered(data.update))
          await emit("OBR_SCENE_METADATA_EVENT_CHANGE", { metadata: scene })
          return {}
        case "OBR_BROADCAST_SEND_MESSAGE":
          await emit("OBR_BROADCAST_MESSAGE_" + data.channel, {
            connectionId: "gm",
            data: data.data,
          })
          return {}
        case "OBR_NOTIFICATION_SHOW":
          if (data.variant === "ERROR") errors.push(data.message)
          return {}
        default:
          return {
            ready: true,
            id: "gm",
            name: "GM",
            role: "GM",
            connectionId: "gm",
            color: "#eeeeee",
            players: [],
            selection: [item.id],
            items: data.ids ? board.filter(i => data.ids.includes(i.id)) : board,
            metadata: id === "OBR_SCENE_GET_METADATA" ? scene : {},
            bounds: {
              width: 150,
              height: 150,
              min: { x: 0, y: 0 },
              max: { x: 150, y: 150 },
              center: { x: 75, y: 75 },
            },
          }
      }
    } catch (e) {
      errors.push(String(e))
      throw e
    }
  })
  await page.goto(origin + "/test-room")
  return state
}

for (const clash of [false, true]) {
  test(
    (clash ? "CLASH" : "REcombat") + " packaged HP edits, badges and removal",
    async t => {
      const browser = await chromium.launch({
        executablePath:
          process.env.PLAYWRIGHT_CHROME_PATH ?? (existsSync(chrome) ? chrome : undefined),
      })
      t.after(() => browser.close())
      const page = await browser.newPage()
      page.setDefaultTimeout(7500)
      const item = token()
      if (clash) {
        item.metadata = {
          [prefix + "clash"]: true,
          [prefix + "clash_currentHP"]: "10",
          [prefix + "clash_maxHP"]: "10",
          [prefix + "clash_armorClass"]: "10",
        }
      }
      const state = await room(page, clash ? native : primary, item)
      const panel = page.frameLocator('[name="action"]')
      const hp = panel.getByLabel("ХП Манекен", { exact: true })
      const badge = kind =>
        [...state.local.values()].find(
          i => i.attachedTo === item.id && i.name === "REcombat · " + kind,
        )
      const label = () => badge("hp-value")?.text.plainText
      const width = () => badge("hp-fill")?.commands[1][1]
      const button = name => panel.getByRole("button", { name, exact: true })
      const set = async (field, value) => {
        const input = panel.getByLabel(field + " Манекен", { exact: true })
        await input.fill(value)
        await input.press("Enter")
      }
      const add = () => panel.getByRole("button", { name: /Выделенные токены/ }).click()
      if (!clash) await add()
      await expect.poll(label).toBe("10/10")
      if (!clash) await panel.getByRole("button", { name: /Начать бой/ }).click()
      await expect.poll(() => !!badge("turn-mark")).toBe(true)
      await expect.poll(() => badge("shield-value")?.text.plainText).toBe("10")
      if (!clash) {
        await panel.getByRole("button", { name: "Состояния", exact: true }).click()
        const modal = page.frameLocator('[name="conditions-modal"]')
        const conditions = modal.getByRole("region", { name: "Состояния Манекен" })
        await modal.getByRole("button", { name: "Проклят" }).click()
        await conditions.getByLabel("Источник состояния Манекен").fill("Кольцо")
        await conditions.getByRole("button", { name: "Добавить состояние" }).click()
        await expect.poll(() => badge("condition-icon-cursed")?.type).toBe("PATH")
        assert.ok(badge("condition-icon-cursed").commands.length > 0)
        assert.equal(badge("condition-label-cursed"), undefined)
        await expect
          .poll(() => item.metadata["com.toaldo27.recombat/conditions"]?.effects?.length)
          .toBe(1)
        await modal.getByRole("button", { name: "Закрыть окно состояний" }).click()
        await expect
          .poll(() =>
            state.tools.some(
              tool => tool.id === "com.toaldo27.recombat/condition-inspect",
            ),
          )
          .toBe(true)
        await expect
          .poll(() =>
            state.modes.some(
              mode => mode.id === "com.toaldo27.recombat/condition-inspect-mode",
            ),
          )
          .toBe(true)
        const condition = badge("condition-cursed")
        await state.sendTool("ACTIVATE")
        await state.sendTool("TOOL_MOVE", {
          pointerPosition: condition.position,
          altKey: false,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
        })
        await expect
          .poll(
            () =>
              [...state.local.values()].find(
                i => i.name === "REcombat · подсказка состояния",
              )?.text.plainText,
          )
          .toBe("Проклят")
        const hint = [...state.local.values()].find(
          i => i.name === "REcombat · подсказка состояния",
        )
        assert.equal(hint.style.pointerDirection, "UP")
        assert.ok(hint.position.x > 0 && hint.position.x < 296)
        await state.sendTool("DEACTIVATE")
        await expect
          .poll(() =>
            [...state.local.values()].some(
              i => i.name === "REcombat · подсказка состояния",
            ),
          )
          .toBe(false)
      }
      // The bundled SDK receives a movement event before the simulated host
      // updates its bounds. Every existing marker must follow the token.
      const markers = [...state.local.values()].filter(i => i.attachedTo === item.id)
      const positions = new Map(markers.map(i => [i.id, { ...i.position }]))
      const originalPosition = { ...item.position }
      item.position = { x: originalPosition.x + 180, y: originalPosition.y - 90 }
      await state.sendItems()
      await expect
        .poll(() =>
          markers.every(({ id }) => {
            const current = state.local.get(id)
            const before = positions.get(id)
            return (
              current &&
              Math.abs(current.position.x - before.x - 180) < 0.001 &&
              Math.abs(current.position.y - before.y + 90) < 0.001
            )
          }),
        )
        .toBe(true)
      item.position = originalPosition
      await state.sendItems()
      await expect
        .poll(() =>
          markers.every(({ id }) => {
            const current = state.local.get(id)
            const before = positions.get(id)
            return (
              current &&
              Math.abs(current.position.x - before.x) < 0.001 &&
              Math.abs(current.position.y - before.y) < 0.001
            )
          }),
        )
        .toBe(true)
      assert.equal(state.local.size, markers.length)
      const full = width()
      if (!clash) await panel.getByLabel("Параметры Манекен", { exact: true }).click()
      if (!clash) {
        const effect = panel.getByRole("region", { name: "Временное КЗ Манекен" })
        await effect.getByLabel("Временное КЗ Манекен", { exact: true }).fill("23")
        await effect.getByLabel("Раунды временного КЗ Манекен", { exact: true }).fill("1")
        await effect.getByRole("button", { name: "Применить временное КЗ" }).click()
        await expect.poll(() => badge("shield")?.style.fillColor).toBe("#2375c4")
        await expect.poll(() => badge("shield-value")?.text.plainText).toBe("23")
        await panel.getByRole("button", { name: /^Следующий ход/ }).click()
        await expect.poll(() => badge("shield")?.style.fillColor).toBe("#607180")
        await expect.poll(() => badge("shield-value")?.text.plainText).toBe("10")
        await expect.poll(() => item.metadata[profile]?.temporaryAc).toBeNull()
        await button("Предыдущий ход").click()
        await expect.poll(() => badge("shield-value")?.text.plainText).toBe("23")
        await panel.getByRole("button", { name: /^Следующий ход/ }).click()
        await expect.poll(() => badge("shield-value")?.text.plainText).toBe("10")
      }
      await set("Временные ХП", "2")
      await expect.poll(label).toBe("10/10 +2")
      await set("ХП", "−5")
      await expect(hp).toHaveValue("7")
      await expect.poll(label).toBe("7/10")
      assert.ok(width() < full)
      await set("ХП", "+2")
      await expect.poll(label).toBe("9/10")
      await set("ХП", "−2")
      await expect.poll(label).toBe("7/10")
      await set("ХП", "+1")
      await expect.poll(label).toBe("8/10")
      await set("ХП", "+90")
      await expect.poll(label).toBe("10/10")
      assert.equal(width(), full)
      await set("ХП", "3")
      await expect.poll(label).toBe("3/10")
      if (clash) {
        item.metadata[prefix + "clash"] = false
        await state.sendItems()
      } else {
        await panel.getByRole("checkbox", { name: "Выбрать всех" }).check()
        await button("Убрать из боя").click()
        await button("Убрать").click()
      }
      await expect(hp).toHaveCount(0)
      await expect.poll(() => state.local.size).toBe(0)
      const reads = state.localReads
      await page.reload()
      await panel.getByText(clash ? /В CLASH нажмите/ : "Пока никого").waitFor()
      await expect.poll(() => state.localReads).toBeGreaterThan(reads + 1)
      assert.equal(state.local.size, 0)
      if (clash) {
        item.metadata[prefix + "clash"] = true
        await state.sendItems()
      } else {
        assert.equal(item.metadata[profile].hp, 3)
        await add()
      }
      await expect(hp).toHaveValue("3")
      await expect.poll(label).toBe("3/10")
      assert.equal(
        [...state.local.values()].filter(i => i.name.endsWith("hp-value")).length,
        1,
      )
      state.items = []
      await state.sendItems()
      await expect(hp).toHaveCount(0)
      await expect.poll(() => state.local.size).toBe(0)
      assert.deepEqual(state.errors, [])
    },
  )
}
