import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { chromium, expect } from "@playwright/test"

const origin = "http://127.0.0.1:4897"
const hostOrigin = "http://127.0.0.1:4898"
const root = path.resolve("dist")
const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"))
const base = new URL(manifest.action.popover, origin).pathname
const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe"

// These are real built extension frames and the real SDK. The parent models
// Owlbear's subscriptions, including unsubscribe for the whole frame/channel.
const host =
  "<body><script>" +
  String.raw`
 const extensionOrigin = "http://127.0.0.1:4897"
 const listeners = new Map()
 const ref = "?obrref=" + encodeURIComponent(btoa(location.origin + " room"))
 function addFrame(name, url) {
   const frame = document.createElement("iframe")
   frame.name = name
   frame.allow = "autoplay"
   frame.src = extensionOrigin + url + (url.includes("?") ? "&" : "?") + ref.slice(1)
   frame.style = "width:520px;height:680px"
   frame.onload = () => frame.contentWindow.postMessage({id:"OBR_READY", data:{ref:"trial", userId:"gm"}}, extensionOrigin)
   document.body.append(frame)
 }
 window.emitEvent = (id, data) => {
   for (const f of document.querySelectorAll("iframe"))
     f.contentWindow.postMessage({id,data}, extensionOrigin)
 }
 window.emitBroadcast = (channel, data) => {
   for (const f of document.querySelectorAll("iframe"))
     if (listeners.get(f.name)?.has(channel))
       f.contentWindow.postMessage({id:"OBR_BROADCAST_MESSAGE_"+channel, data:{connectionId:"gm",data}}, extensionOrigin)
 }
 window.openPlayer = url => addFrame("round-announcement",url)
 window.closeRound = () => document.querySelector('[name="round-announcement"]')?.remove()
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
    args: [
      "--autoplay-policy=user-gesture-required",
      "--disable-features=PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies",
    ],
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
        probe.audioContext = this.context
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
  let dropMute = false
  const errors = []
  page.on("pageerror", e => errors.push(e.message))
  await page.route("**/*", async route => {
    const url = new URL(route.request().url())
    if (url.origin === hostOrigin && url.pathname === "/host")
      return route.fulfill({ contentType: "text/html", body: host })
    if (url.origin !== origin) return route.abort()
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
        if (dropMute && data.data?.command === "configure" && data.data.enabled === false)
          return {}
        await page.evaluate(
          ({ channel, data }) => window.emitBroadcast(channel, data),
          data,
        )
        return {}
      case "OBR_MODAL_OPEN":
        await page.evaluate(url => window.openPlayer(url), data.url)
        return {}
      case "OBR_MODAL_CLOSE":
        await page.evaluate(() => window.closeRound())
        return {}
      case "OBR_VIEWPORT_GET_WIDTH":
        return { width: 1200 }
      case "OBR_VIEWPORT_GET_HEIGHT":
        return { height: 800 }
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
  await page.goto(hostOrigin + "/host")
  const action = page.frameLocator('[name="action"]')
  // Start the initial autoplay attempt before the first user gesture. Otherwise
  // slow frame loading can let the Add click unlock audio before this check.
  await expect
    .poll(() =>
      page
        .frames()
        .find(frame => frame.name() === "recombat-audio")
        ?.evaluate(() => !!window.__audioProbe.audioContext),
    )
    .toBe(true)
  const audioFrame = page.frames().find(frame => frame.name() === "recombat-audio")
  assert.ok(audioFrame)
  await action.getByLabel("Имя участника", { exact: true }).fill("Тест")
  await action.getByRole("button", { name: "Добавить", exact: true }).click()
  await action.getByRole("button", { name: /Параметры звука/ }).click()
  const enable = action.getByRole("button", { name: "Включить звук" })
  const audioState = () =>
    audioFrame.evaluate(() => window.__audioProbe.audioContext.state)
  if ((await audioState()) === "suspended") {
    await expect(enable).toBeEnabled()
    await enable.click()
  }
  await expect.poll(audioState).toBe("running")
  await expect(enable).toHaveCount(0)
  await expect(action.getByRole("button", { name: "Выключить звук" })).toBeVisible()
  assert.equal(audioFrame.parentFrame()?.name(), "background")
  assert.equal(
    page.frames().filter(frame => frame.url().includes("audio.html")).length,
    1,
  )
  const peak = () => audioFrame.evaluate(() => window.__audioProbe.peak)
  await action.getByLabel("Громкость звуков боя").fill("0.65")
  await expect
    .poll(() =>
      audioFrame.evaluate(() =>
        JSON.parse(
          localStorage.getItem("com.toaldo27.recombat/audio-preferences") ?? "{}",
        ),
      ),
    )
    .toMatchObject({ enabled: true, volume: 0.65 })
  await audioFrame.evaluate(() => window.__audioProbe.reset())
  await action.getByRole("button", { name: /Начать бой/ }).click()
  await expect.poll(peak).toBeGreaterThan(0.005)
  assert.ok(
    Math.abs(
      (await audioFrame.evaluate(() => window.__audioProbe.durations.at(-1))) - 1.6,
    ) < 0.01,
  )
  await expect(action.locator(".sync")).toHaveText("● Сохранено")
  await page.locator('iframe[name="action"]').evaluate(element => element.remove())
  assert.equal(audioFrame.isDetached(), false)
  const advance = async () => {
    const turns = Object.values(scene)
      .filter(operation => operation?.kind === "turn")
      .sort((a, b) => a.clock - b.clock)
    const last = turns.at(-1)
    assert.ok(last)
    const id = "test-turn-" + (last.clock + 1)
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
    await page.evaluate(
      metadata => window.emitEvent("OBR_SCENE_METADATA_EVENT_CHANGE", { metadata }),
      scene,
    )
  }
  await page.waitForTimeout(1750)
  await audioFrame.evaluate(() => window.__audioProbe.reset())
  const before = await audioFrame.evaluate(() => window.__audioProbe.strikes)
  await advance()
  await expect
    .poll(() => audioFrame.evaluate(() => window.__audioProbe.strikes))
    .toBe(before + 1)
  await expect.poll(peak).toBeGreaterThan(0.005)
  assert.ok(
    Math.abs(
      (await audioFrame.evaluate(() => window.__audioProbe.durations.at(-1))) - 5.9,
    ) < 0.01,
  )
  await page.evaluate(url => window.addFrame("action", url), manifest.action.popover)
  await action.getByRole("button", { name: /Параметры звука/ }).click()
  await expect(action.getByRole("button", { name: "Выключить звук" })).toBeVisible()
  await action.getByRole("button", { name: "Выключить звук" }).click()
  await expect(action.getByRole("button", { name: "Включить звук" })).toBeVisible()
  await expect
    .poll(() =>
      audioFrame.evaluate(
        () =>
          JSON.parse(
            localStorage.getItem("com.toaldo27.recombat/audio-preferences") ?? "{}",
          ).enabled,
      ),
    )
    .toBe(false)
  await page.locator('iframe[name="action"]').evaluate(element => element.remove())
  await page.waitForTimeout(850)
  await audioFrame.evaluate(() => window.__audioProbe.reset())
  const muted = await audioFrame.evaluate(() => window.__audioProbe.strikes)
  await advance()
  await page.waitForTimeout(400)
  assert.equal(await audioFrame.evaluate(() => window.__audioProbe.strikes), muted)
  assert.equal(await peak(), 0)
  await page.reload()
  await action.getByRole("button", { name: /Параметры звука/ }).click()
  await expect(action.getByRole("button", { name: "Включить звук" })).toBeVisible()
  await action.getByRole("button", { name: "Включить звук" }).click()
  await expect(action.getByRole("button", { name: "Выключить звук" })).toBeVisible()
  await expect(action.getByRole("button", { name: "Включить звук" })).toHaveCount(0)
  const reloadedAudio = page.frames().find(frame => frame.name() === "recombat-audio")
  assert.ok(reloadedAudio)
  await expect
    .poll(() =>
      reloadedAudio.evaluate(
        () =>
          JSON.parse(
            localStorage.getItem("com.toaldo27.recombat/audio-preferences") ?? "{}",
          ).enabled,
      ),
    )
    .toBe(true)
  await page.locator('iframe[name="action"]').evaluate(element => element.remove())
  await reloadedAudio.evaluate(() => window.__audioProbe.reset())
  await advance()
  await expect
    .poll(() => reloadedAudio.evaluate(() => window.__audioProbe.peak))
    .toBeGreaterThan(0.005)
  // A closing action frame can disappear before Owlbear relays its last message.
  // The saved mute should still silence the existing horn and the next round.
  await page.evaluate(url => window.addFrame("action", url), manifest.action.popover)
  await action.getByRole("button", { name: /Параметры звука/ }).click()
  dropMute = true
  await action.getByRole("button", { name: "Выключить звук" }).click()
  await page.locator('iframe[name="action"]').evaluate(element => element.remove())
  const strikes = await reloadedAudio.evaluate(() => window.__audioProbe.strikes)
  await page.waitForTimeout(300)
  await reloadedAudio.evaluate(() => window.__audioProbe.reset())
  await advance()
  await page.waitForTimeout(400)
  assert.equal(await reloadedAudio.evaluate(() => window.__audioProbe.strikes), strikes)
  assert.equal(await reloadedAudio.evaluate(() => window.__audioProbe.peak), 0)
  assert.deepEqual(errors, [])
})
