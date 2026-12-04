import { expect, test, type Frame, type Page } from "@playwright/test"
import type { Metadata, Modal, Popover } from "@owlbear-rodeo/sdk"

type AudioProbe = Window & {
  __audioProbe: {
    contexts: number
    strikes: number
    durations: number[]
    peak: number
    reset(): void
  }
  __obrMock?: {
    receiveMetadata(metadata: Metadata): void
    receiveBroadcast(
      channel: string,
      message: { data: unknown; connectionId: string },
    ): void
  }
}

const probe = (frame: Frame) =>
  frame.evaluate(() => {
    const { contexts, strikes, peak } = (window as AudioProbe).__audioProbe
    return { contexts, strikes, peak }
  })

async function audioRoom(page: Page, clash = false, blockAutoplay = false) {
  let metadata: Metadata = {}
  const popovers: Popover[] = []
  const announcements: Modal[] = []
  const errors: string[] = []
  page.on("pageerror", cause => errors.push(cause.message))
  await page.context().addInitScript(blocked => {
    const state = {
      contexts: 0,
      strikes: 0,
      durations: [] as number[],
      peak: 0,
      reset() {
        state.peak = 0
      },
    }
    const target = window as AudioProbe & { __strictBroadcast?: boolean }
    target.__strictBroadcast = true
    target.__audioProbe = state
    const Original = window.AudioContext
    let activated = false
    document.addEventListener(
      "pointerdown",
      () => {
        activated = true
      },
      true,
    )
    window.AudioContext = class extends Original {
      constructor(options?: AudioContextOptions) {
        super(options)
        state.contexts++
      }
      resume() {
        if (blocked && !activated) return new Promise<void>(() => {})
        return super.resume()
      }
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
      state.strikes++
      state.durations.push(this.buffer?.duration ?? 0)
      return start.apply(this, args)
    }
    // Observe actual samples after the gain/mute stage, adjacent to the browser
    // output. No fake AudioContext or start-count-only assertion can pass this.
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (
      destination: AudioNode | AudioParam,
      output?: number,
      input?: number,
    ) {
      if (destination instanceof AudioDestinationNode) {
        const analyser = this.context.createAnalyser()
        analyser.fftSize = 256
        connect.call(this, analyser)
        const samples = new Float32Array(analyser.fftSize)
        setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          for (const sample of samples)
            state.peak = Math.max(state.peak, Math.abs(sample))
        }, 5)
      }
      return (
        connect as (
          this: AudioNode,
          destination: AudioNode | AudioParam,
          output?: number,
          input?: number,
        ) => AudioNode
      ).call(this, destination, output, input)
    } as typeof AudioNode.prototype.connect
  }, blockAutoplay)
  const frames = () => page.frames().filter(frame => frame.parentFrame())
  const notifyMetadata = async () => {
    await Promise.all(
      frames().map(frame =>
        frame.evaluate(value => {
          const target = window as AudioProbe
          target.__obrMock?.receiveMetadata(value)
        }, metadata),
      ),
    )
  }
  await page.exposeBinding("__obrGetMetadata", () => metadata)
  await page.exposeBinding("__obrGetItems", () =>
    clash
      ? ["one", "two"].map((id, index) => ({
          id,
          name: id,
          type: "IMAGE",
          layer: "CHARACTER",
          visible: true,
          position: { x: index * 150, y: 0 },
          metadata: {
            "com.battle-system.clash/clash": true,
            "com.battle-system.clash/clash_initiative": 2 - index,
          },
        }))
      : [],
  )
  await page.exposeBinding("__obrSetMetadata", async (_, patch: Metadata) => {
    metadata = { ...metadata, ...patch }
    await notifyMetadata()
  })
  await page.exposeBinding(
    "__obrBroadcast",
    async (_, channel: string, data: unknown) => {
      await Promise.all(
        frames().map(frame =>
          frame.evaluate(
            ({ channel, data }) => {
              const target = window as AudioProbe
              target.__obrMock?.receiveBroadcast(channel, {
                data,
                connectionId: "host",
              })
            },
            { channel, data },
          ),
        ),
      )
    },
  )
  await page.exposeBinding("__obrOpenPopover", async (_, popover: Popover) => {
    popovers.push(popover)
    await page.evaluate(value => {
      if (document.getElementById(value.id)) return
      const iframe = document.createElement("iframe")
      iframe.id = value.id
      iframe.name = "audio"
      iframe.title = "Sword audio player"
      iframe.src = value.url
      iframe.allow = "autoplay"
      iframe.style.cssText = `position:fixed;right:12px;top:100px;border:0;width:${value.width}px;height:${value.height}px;z-index:10`
      document.body.append(iframe)
    }, popover)
  })
  await page.exposeBinding("__obrClosePopover", async (_, id: string) => {
    await page.evaluate(id => document.getElementById(id)?.remove(), id)
  })
  await page.exposeBinding("__obrOpenModal", async (_, modal: Modal) => {
    announcements.push(modal)
    await page.evaluate(value => {
      const frame = document.createElement("iframe")
      frame.id = value.id
      frame.name = "round-announcement"
      frame.src = value.url
      frame.style.cssText =
        "position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:310px;height:248px;border:0;pointer-events:none"
      document.body.append(frame)
    }, modal)
  })
  await page.exposeBinding("__obrCloseModal", async (_, id: string) => {
    await page.evaluate(id => document.getElementById(id)?.remove(), id)
  })
  await page.exposeBinding(
    "__obrResizePopover",
    async (_, id: string, dimension: "width" | "height", value: number) => {
      await page.evaluate(
        ({ id, dimension, value }) => {
          const iframe = document.getElementById(id)
          if (iframe) iframe.style[dimension] = `${value}px`
        },
        { id, dimension, value },
      )
    },
  )
  await page.goto(`/tests/browser/audio-host.html${clash ? "?clash" : ""}`)
  return { popovers, announcements, errors }
}

test("background audio survives panel closure, and mute persists", async ({ page }) => {
  await page.setViewportSize({ width: 950, height: 950 })
  const room = await audioRoom(page)
  const action = page.frame({ name: "action" })!
  const background = page.frame({ name: "background" })!
  await expect.poll(() => page.frame({ name: "recombat-audio" }) !== null).toBe(true)
  const audio = page.frame({ name: "recombat-audio" })!
  expect(audio.parentFrame()).toBe(background)
  expect(room.popovers).toEqual([])
  await page.locator('iframe[name="action"]').evaluate(element => {
    const frame = element as HTMLIFrameElement
    frame.style.width = "400px"
  })
  await action.getByRole("button", { name: /Параметры звука/ }).click()
  const trigger = await action
    .getByRole("button", { name: /Параметры звука/ })
    .boundingBox()
  const settings = await action.getByRole("region", { name: "Звуки боя" }).boundingBox()
  expect(trigger && settings && settings.y >= trigger.y + trigger.height).toBeTruthy()
  await expect(action.getByRole("button", { name: "Выключить звук" })).toBeVisible()
  await action.getByLabel("Громкость звуков боя").fill("0.65")
  await action.getByRole("textbox", { name: "Имя участника", exact: true }).fill("Воин")
  await action.getByRole("button", { name: "Добавить", exact: true }).click()
  await action.getByRole("textbox", { name: "Имя участника", exact: true }).fill("Маг")
  await action.getByRole("button", { name: "Добавить", exact: true }).click()
  await audio.evaluate(() => (window as AudioProbe).__audioProbe.reset())
  await action.getByRole("button", { name: /^Начать бой/ }).click()
  await expect.poll(async () => (await probe(audio)).peak).toBeGreaterThan(0.005)
  expect(
    await audio.evaluate(() => (window as AudioProbe).__audioProbe.durations[0]),
  ).toBeCloseTo(1.6, 2)
  await page.locator('iframe[name="action"]').evaluate(element => element.remove())
  await page.waitForTimeout(1750)
  await audio.evaluate(() => (window as AudioProbe).__audioProbe.reset())
  await background.evaluate(async () => {
    const source = "/src/store.ts"
    const { store } = await import(source)
    await store.advance(1)
  })
  await expect.poll(async () => (await probe(audio)).peak).toBeGreaterThan(0.005)
  expect(
    await audio.evaluate(() => (window as AudioProbe).__audioProbe.durations[1]),
  ).toBeCloseTo(0.72, 2)
  await page.waitForTimeout(850)
  await audio.evaluate(() => (window as AudioProbe).__audioProbe.reset())
  await background.evaluate(async () => {
    const source = "/src/store.ts"
    const { store } = await import(source)
    await store.advance(1)
  })
  await expect.poll(async () => (await probe(audio)).peak).toBeGreaterThan(0.005)
  expect(
    await audio.evaluate(() => (window as AudioProbe).__audioProbe.durations[2]),
  ).toBeCloseTo(5.9, 2)
  await expect
    .poll(() =>
      room.announcements.some(
        item => item.url.includes("round.html") && item.url.includes("to=2"),
      ),
    )
    .toBe(true)
  const announcement = page.frameLocator('iframe[name="round-announcement"]')
  await expect(announcement.locator("#previous")).toHaveText("1")
  await expect(announcement.locator("#next")).toHaveText("2")
  await expect(announcement.locator("body")).toHaveClass(/with-intro/)
  expect(
    room.announcements.every(
      item =>
        item.id.endsWith("/round-announcement") &&
        item.disablePointerEvents &&
        item.hideBackdrop,
    ),
  ).toBe(true)
  expect(room.popovers).toEqual([])
  await page.evaluate(() => {
    const iframe = document.createElement("iframe")
    iframe.name = "controller"
    iframe.src = "/?client=host&role=GM"
    iframe.style.cssText = "width:520px;height:940px;border:0"
    document.body.prepend(iframe)
  })
  const controller = page.frameLocator('iframe[name="controller"]')
  await controller.getByRole("button", { name: /Параметры звука/ }).click()
  await expect(controller.getByRole("button", { name: "Выключить звук" })).toBeVisible()
  await controller.getByRole("button", { name: "Выключить звук" }).click()
  await expect(controller.getByRole("button", { name: "Включить звук" })).toBeVisible()
  await controller.getByLabel("Показывать смену раунда на столе").uncheck()
  await page.waitForTimeout(850)
  await audio.evaluate(() => (window as AudioProbe).__audioProbe.reset())
  const announcements = room.announcements.length
  await controller.getByRole("button", { name: /^Следующий ход/ }).click()
  await controller.getByRole("button", { name: /^Следующий ход/ }).click()
  await page.waitForTimeout(300)
  expect((await probe(audio)).peak).toBe(0)
  expect(room.announcements.length).toBe(announcements)
  await page.reload()
  const reopened = page.frameLocator('iframe[name="action"]')
  await reopened.getByRole("button", { name: /Параметры звука/ }).click()
  await expect(reopened.getByRole("button", { name: "Включить звук" })).toBeVisible()
  await expect(reopened.getByLabel("Показывать смену раунда на столе")).not.toBeChecked()
  expect(room.errors).toEqual([])
})

test("Clash plays after its register closes without opening a widget", async ({
  page,
}) => {
  const room = await audioRoom(page, true)
  const action = page.frame({ name: "action" })!
  const background = page.frame({ name: "background" })!
  await expect(action.getByLabel("КЗ one", { exact: true })).toBeVisible()
  await action.getByRole("button", { name: /Параметры звука/ }).click()
  await expect(action.getByRole("button", { name: "Выключить звук" })).toBeVisible()
  const audio = page.frame({ name: "recombat-audio" })!
  await page.locator('iframe[name="action"]').evaluate(el => el.remove())
  await audio.evaluate(() => (window as AudioProbe).__audioProbe.reset())
  await background.evaluate(() => {
    const data = { "com.battle-system.clash/setting_turncounter": 1 }
    const mock = (window as AudioProbe).__obrMock!
    mock.receiveMetadata(data)
    mock.receiveMetadata(data)
  })
  await expect.poll(async () => (await probe(audio)).peak).toBeGreaterThan(0.005)
  expect((await probe(audio)).strikes).toBe(1)
  expect(room.popovers).toEqual([])
  expect(room.errors).toEqual([])
})
