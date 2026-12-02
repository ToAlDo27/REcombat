import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { chromium, expect } from "@playwright/test"

const origin = "http://127.0.0.1:4897"
const root = path.resolve("dist")
const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"))
const base = new URL(manifest.action.popover, origin).pathname
const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe"

// These are real built extension frames and the real SDK. The parent models
// Owlbear's subscriptions, including unsubscribe for the whole frame/channel.
const host =
  "<body><script>" +
  String.raw`
 const listeners = new Map()
 const ref = "?obrref=" + encodeURIComponent(btoa(location.origin + " room"))
 function addFrame(name, url) {
   const frame = document.createElement("iframe")
   frame.name = name
   frame.allow = "autoplay"
   frame.src = url + (url.includes("?") ? "&" : "?") + ref.slice(1)
   frame.style = "width:520px;height:680px"
   frame.onload = () => frame.contentWindow.postMessage({id:"OBR_READY", data:{ref:"trial", userId:"gm"}}, location.origin)
   document.body.append(frame)
 }
 window.emitEvent = (id, data) => {
   for (const f of document.querySelectorAll("iframe"))
     f.contentWindow.postMessage({id,data}, location.origin)
 }
 window.emitBroadcast = (channel, data) => {
   for (const f of document.querySelectorAll("iframe"))
     if (listeners.get(f.name)?.has(channel))
       f.contentWindow.postMessage({id:"OBR_BROADCAST_MESSAGE_"+channel, data:{connectionId:"gm",data}}, location.origin)
 }
 window.openPlayer = url => addFrame("audio",url)
 window.addEventListener("message",async event => {
   const message = event.data
   if (!message?.id?.startsWith("OBR_")) return
   const frame = [...document.querySelectorAll("iframe")].find(f => f.contentWindow === event.source)
   if (!frame) return
   if (message.id === "OBR_BROADCAST_SUBSCRIBE") {
     if (!listeners.has(frame.name)) listeners.set(frame.name,new Set())
     listeners.get(frame.name).add(message.data.channel)
   } else if (message.id === "OBR_BROADCAST_UNSUBSCRIBE") {
     listeners.get(frame.name)?.delete(message.data.channel)
   } else if (message.nonce) {
     try {
       const data = await window.reply(message)
       event.source.postMessage({id:message.id+"_RESPONSE"+message.nonce,data},event.origin)
     } catch (error) {
       event.source.postMessage({id:message.id+"_ERROR"+message.nonce,data:String(error)},event.origin)
     }
   }
 })
 addFrame("action",` +
  JSON.stringify(manifest.action.popover) +
  `)
 addFrame("background",` +
  JSON.stringify(manifest.background_url) +
  `)
` +
  "</script>"

test("packaged audio plays after activation and volume changes with real SDK subscriptions", async t => {
  const browser = await chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROME_PATH ?? (existsSync(chrome) ? chrome : undefined),
  })
  t.after(() => browser.close())
  const context = await browser.newContext()
  await context.addInitScript(() => {
    const probe = {
      peak: 0,
      strikes: 0,
      durations: [],
      reset() {
        probe.peak = 0
      },
    }
    Object.assign(window, { __audioProbe: probe })
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      probe.strikes++
      probe.durations.push(this.buffer?.duration ?? 0)
      return start.apply(this, args)
    }
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (destination, output, input) {
      if (destination instanceof AudioDestinationNode) {
        const analyser = this.context.createAnalyser()
        analyser.fftSize = 256
        connect.call(this, analyser)
        const samples = new Float32Array(analyser.fftSize)
        setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          for (const sample of samples)
            probe.peak = Math.max(probe.peak, Math.abs(sample))
        }, 5)
      }
      return connect.call(this, destination, output, input)
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7500)
  const scene = {}
  const errors = []
  page.on("pageerror", e => errors.push(e.message))
  await page.route("**/*", async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === "/host")
      return route.fulfill({ contentType: "text/html", body: host })
    if (!url.pathname.startsWith(base)) return route.abort()
    const file = path.resolve(root, url.pathname.slice(base.length) || "index.html")
    if (!file.startsWith(root + path.sep)) return route.abort()
    return route.fulfill({ path: file })
  })
  await page.exposeFunction("reply", async ({ id, data }) => {
    switch (id) {
      case "OBR_SCENE_SET_METADATA":
        Object.assign(scene, data.update)
        await page.evaluate(
          metadata => window.emitEvent("OBR_SCENE_METADATA_EVENT_CHANGE", { metadata }),
          scene,
        )
        return {}
      case "OBR_BROADCAST_SEND_MESSAGE":
        await page.evaluate(
          ({ channel, data }) => window.emitBroadcast(channel, data),
          data,
        )
        return {}
      case "OBR_POPOVER_OPEN":
        await page.evaluate(url => window.openPlayer(url), data.url)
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
          items: [],
          metadata: id === "OBR_SCENE_GET_METADATA" ? scene : {},
          selection: [],
          bounds: {
            width: 150,
            height: 150,
            min: { x: 0, y: 0 },
            max: { x: 150, y: 150 },
            center: { x: 75, y: 75 },
          },
        }
    }
  })
  await page.goto(origin + "/host")
  const action = page.frameLocator('[name="action"]')
  await action.getByLabel("Имя участника", { exact: true }).fill("Тест")
  await action.getByRole("button", { name: "Добавить", exact: true }).click()
  await action.getByRole("button", { name: "Включить звук", exact: true }).click()
  const audio = page.frameLocator('[name="audio"]')
  await audio.getByRole("button", { name: "Разрешить и проверить звук" }).click()
  await expect(
    action.getByRole("button", { name: "Звук включён", exact: true }),
  ).toBeVisible()
  const audioFrame = page.frame({ name: "audio" })
  const peak = () => audioFrame.evaluate(() => window.__audioProbe.peak)
  await expect.poll(peak).toBeGreaterThan(0.005)

  await action.getByLabel("Громкость удара меча").fill("0.65")
  await expect
    .poll(() =>
      audioFrame.evaluate(() =>
        JSON.parse(
          localStorage.getItem("com.toaldo27.recombat/audio-preferences") ?? "{}",
        ),
      ),
    )
    .toMatchObject({ enabled: true, volume: 0.65 })
  await page.waitForTimeout(500)
  const beforeStart = await audioFrame.evaluate(() => window.__audioProbe.strikes)
  await audioFrame.evaluate(() => window.__audioProbe.reset())
  await action.getByRole("button", { name: /Начать бой/ }).click()
  await expect
    .poll(() => audioFrame.evaluate(() => window.__audioProbe.strikes))
    .toBe(beforeStart + 1)
  await expect.poll(peak).toBeGreaterThan(0.005)
  assert.ok(
    Math.abs(
      (await audioFrame.evaluate(() => window.__audioProbe.durations.at(-1))) - 0.85,
    ) < 0.01,
  )

  await action.getByRole("button", { name: "Звук включён", exact: true }).click()
  await expect(
    action.getByRole("button", { name: "Включить звук", exact: true }),
  ).toBeVisible()
  await action.getByRole("button", { name: "Включить звук", exact: true }).click()
  await expect(
    action.getByRole("button", { name: "Звук включён", exact: true }),
  ).toBeVisible()
  await page.waitForTimeout(950)
  const beforeNext = await audioFrame.evaluate(() => window.__audioProbe.strikes)
  await audioFrame.evaluate(() => window.__audioProbe.reset())
  await action.getByRole("button", { name: /Следующий ход/ }).click()
  await expect
    .poll(() => audioFrame.evaluate(() => window.__audioProbe.strikes))
    .toBe(beforeNext + 1)
  await expect.poll(peak).toBeGreaterThan(0.005)
  assert.ok(
    Math.abs(
      (await audioFrame.evaluate(() => window.__audioProbe.durations.at(-1))) - 0.46,
    ) < 0.01,
  )
  await expect(action.locator(".sync")).toHaveText("● Сохранено")

  await page.locator('iframe[name="action"]').evaluate(element => element.remove())
  const turns = Object.values(scene)
    .filter(operation => operation?.kind === "turn")
    .sort((a, b) => a.clock - b.clock)
  const last = turns.at(-1)
  assert.ok(last)
  const id = "remote-turn-for-audio-test"
  scene["com.toaldo27.recombat/op/" + id] = {
    schema: 1,
    idempotencyId: id,
    actorId: "remote",
    clock: last.clock + 1,
    kind: "turn",
    combatantId: last.combatantId,
    round: last.round + 1,
    active: true,
    expectedEventId: last.idempotencyId,
  }
  await page.waitForTimeout(500)
  const beforeRemote = await audioFrame.evaluate(() => window.__audioProbe.strikes)
  await audioFrame.evaluate(() => window.__audioProbe.reset())
  await page.evaluate(
    metadata => window.emitEvent("OBR_SCENE_METADATA_EVENT_CHANGE", { metadata }),
    scene,
  )
  await expect
    .poll(() => audioFrame.evaluate(() => window.__audioProbe.strikes))
    .toBe(beforeRemote + 1)
  await expect.poll(peak).toBeGreaterThan(0.005)
  assert.deepEqual(errors, [])
})
