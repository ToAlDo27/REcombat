import { expect, test, type Page } from "@playwright/test"
import { startLssMock, token } from "./lss-mock"
import { SharedScene, rows, type MockWindow } from "./room"

const characterId = "65400000000000000000ab01"

test("the GM's mocked LSS stream and commands synchronize HP and initiative for another player", async ({
  context,
}) => {
  let hp = 18,
    temp = 5,
    armor = 17,
    maxHp = 50,
    revision = 0
  let loseNextResponse = false
  let blockReceipt = false
  let rateLimitNext = false
  let permitDamage = true
  const commands: string[] = []
  const commandAttempts: string[] = []
  const receipts = new Map<string, unknown>()
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization,content-type,accept",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-expose-headers": "retry-after",
  }
  const snapshot = () => {
    const version = new Date(Date.UTC(2026, 11, 11, 12, 0, revision)).toISOString()
    return {
      characterId,
      serverVersion: version,
      snapshotVersion: version,
      freshness: "current",
      snapshot: {
        characterId,
        name: "Гоблин",
        hp: { current: hp, max: maxHp, temp },
        ac: armor,
      },
      actions: [
        ...(permitDamage ? ["health.damage"] : []),
        "health.heal",
        "hp.temp.set",
        "initiative.roll",
      ],
    }
  }
  await context.route("https://api.longstoryshort.app/**", async route => {
    const request = route.request()
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
    const path = new URL(request.url()).pathname
    if (request.method() === "GET" && path.includes("/commands/") && blockReceipt)
      return route.fulfill({ status: 404, headers })
    if (request.method() === "GET" && path.includes("/commands/"))
      return route.fulfill({ headers, json: receipts.get(path.split("/").at(-1)!) ?? {} })
    if (request.method() === "GET" && path.endsWith(characterId))
      return route.fulfill({ headers, json: snapshot() })
    if (request.method() === "POST" && path.endsWith("/commands")) {
      const { requestId, action } = request.postDataJSON() as {
        requestId: string
        action: { type: string; amount?: number }
      }
      commandAttempts.push(requestId)
      if (rateLimitNext) {
        rateLimitNext = false
        return route.fulfill({ status: 429, headers: { ...headers, "retry-after": "0" } })
      }
      commands.push(action.type)
      let receipt: unknown
      if (action.type === "initiative.roll") {
        receipt = {
          characterId,
          requestId,
          phase: "rolled",
          rollId: "test-roll",
          roll: { record: { total: 19 } },
        }
      } else {
        if (action.type === "health.damage") {
          const used = Math.min(temp, action.amount!)
          temp -= used
          hp = Math.max(0, hp - action.amount! + used)
        } else if (action.type === "health.heal") hp = Math.min(50, hp + action.amount!)
        else if (action.type === "hp.temp.set") temp = action.amount!
        revision++
        receipt = {
          characterId,
          requestId,
          phase: "saved",
          serverVersion: snapshot().serverVersion,
        }
      }
      receipts.set(requestId, receipt)
      if (loseNextResponse) {
        loseNextResponse = false
        return route.fulfill({ status: 503, headers })
      }
      return route.fulfill({ status: 201, headers, json: receipt })
    }
    return route.fulfill({ status: 404, headers })
  })

  const scene = new SharedScene("shared")
  scene.items = [token]
  const gm = await scene.page(context, "Мастер", "GM")
  const player = await scene.page(context, "Игрок")
  const secondGm = await scene.page(context, "Мастер2", "GM")
  const startGm = (page: Page, gmId: string) => startLssMock(page, gmId, snapshot())
  await Promise.all([startGm(gm, "Мастер"), startGm(secondGm, "Мастер2")])
  await player.evaluate(async () => {
    await import("/src/background.ts")
  })
  await gm.evaluate(
    ({ characterId }) => {
      (
        window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
      ).__sendLssEvent("roster", {
        characters: [
          { characterId, name: "Гоблин" },
          { characterId: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "Гоблин" },
        ],
      })
    },
    { characterId },
  )
  await gm.getByRole("button", { name: /Выбрать из сцены/ }).click()
  await gm.getByRole("button", { name: "Настроить токен Гоблин" }).click()
  const form = gm.getByRole("form", { name: "Карточка токена Гоблин" })
  const roster = form.getByLabel("Выбрать персонажа комнаты LSS")
  await expect(roster.locator("option")).toHaveCount(3)
  await roster.selectOption(characterId)
  await expect(form.getByLabel("Персонаж LSS", { exact: true })).toHaveValue(characterId)
  await form.getByRole("button", { name: "Сохранить и добавить в бой" }).click()
  await secondGm.evaluate(
    async ({ characterId }) => {
      const { approveLssBinding } = await import("/src/lssBindings.ts")
      await approveLssBinding("mock-room", "Мастер2", "lss-goblin", characterId)
    },
    { characterId },
  )
  await expect(secondGm.locator(".lss-connection summary")).toContainText("Связь активна")
  for (const page of [gm, player]) {
    await expect(rows(page)).toHaveCount(1)
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("18")
    await expect(page.getByLabel("КЗ Гоблин", { exact: true })).toHaveValue("17")
  }
  armor = 41
  hp = 21
  revision++
  await gm.evaluate(data => {
    (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent("character", data)
  }, snapshot())
  for (const page of [gm, player]) {
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("21")
    await expect(page.getByLabel("КЗ Гоблин", { exact: true })).toHaveValue("")
    await expect(page.getByText("LSS: недоступны КЗ.")).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const badge = (window as MockWindow).__obrMock.local.find(item =>
            item.name.endsWith("shield-value"),
          )
          return badge?.type === "TEXT" ? badge.text.plainText : ""
        }),
      )
      .toBe("—")
  }
  maxHp = 1_000_001
  hp = 1
  armor = 19
  revision++
  await gm.evaluate(data => {
    (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent("character", data)
  }, snapshot())
  for (const page of [gm, player]) {
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("")
    await expect(page.getByLabel("КЗ Гоблин", { exact: true })).toHaveValue("19")
    const select = page.getByRole("checkbox", { name: "Выбрать Гоблин" })
    await select.check()
    await page.getByLabel("Урон", {exact:true}).fill("2")
    await expect(page.getByRole("button",{name:/По отметкам/})).toBeDisabled()
    await expect(page.getByRole("button",{name:"Убрать из боя",exact:true})).toBeEnabled()
    await page.getByLabel("Урон", {exact:true}).fill("")
    await select.uncheck()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const badge = (window as MockWindow).__obrMock.local.find(item =>
            item.name.endsWith("hp-value"),
          )
          return badge?.type === "TEXT" ? badge.text.plainText : ""
        }),
      )
      .toBe("—/— +5")
  }
  maxHp = 50
  armor = 17
  hp = 18
  revision++
  await gm.evaluate(data => {
    (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent("character", data)
  }, snapshot())
  await expect(gm.getByLabel("КЗ Гоблин", { exact: true })).toHaveValue("17")
  revision++
  const withoutTemp = snapshot()
  await gm.evaluate(data => {
    const send = (window as Window & { __sendLssEvent: (type: string, value: unknown) => void }).__sendLssEvent
    send("character", {
      ...data,
      snapshot: { ...data.snapshot, hp: { current: data.snapshot.hp.current, max: data.snapshot.hp.max } },
    })
  }, withoutTemp)
  for (const page of [gm, player]) {
    await expect(page.getByText("LSS: недоступны временные ХП.")).toBeVisible()
    await expect.poll(() => page.evaluate(() => {
      const badge = (window as MockWindow).__obrMock.local.find(item => item.name.endsWith("hp-value"))
      return badge?.type === "TEXT" ? badge.text.plainText : ""
    })).toBe("18/50 +?")
  }
  await rows(gm).getByLabel("Параметры Гоблин").click()
  await expect(gm.getByLabel("Временные ХП Гоблин", { exact: true })).toHaveValue("")
  await expect(gm.getByLabel("Временные ХП Гоблин", { exact: true })).toBeDisabled()
  await rows(gm).getByLabel("Параметры Гоблин").click()
  revision++
  await gm.evaluate(data => {
    const send = (window as Window & { __sendLssEvent: (type: string, value: unknown) => void }).__sendLssEvent
    send("character", data)
  }, snapshot())
  await expect(gm.getByText("LSS: недоступны временные ХП.")).toHaveCount(0)
  const oldSnapshot = snapshot()
  hp = 21
  armor = 19
  revision++
  await gm.evaluate(data => {
    const send = (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent
    send("character", data)
  }, snapshot())
  for (const page of [gm, player]) {
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("21")
    await expect(page.getByLabel("КЗ Гоблин", { exact: true })).toHaveValue("19")
  }
  await gm.evaluate(data => {
    const send = (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent
    send("character", data)
  }, oldSnapshot)
  await secondGm.evaluate(data => {
    const send = (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent
    send("character", data)
  }, oldSnapshot)
  await expect(gm.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("21")
  hp = 18
  armor = 17
  revision++
  await gm.evaluate(data => {
    const send = (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent
    send("character", data)
  }, snapshot())
  await expect(player.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("18")
  await player.getByLabel("ХП Гоблин", { exact: true }).fill("-8")
  await player.getByLabel("ХП Гоблин", { exact: true }).press("Enter")
  for (const page of [gm, player])
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("15")
  expect(temp).toBe(0)
  expect(commands).toEqual(["health.damage"])
  await Promise.all([
    (async () => {
      const field = gm.getByLabel("ХП Гоблин", { exact: true })
      await field.fill("-3")
      await field.press("Enter")
    })(),
    (async () => {
      const field = player.getByLabel("ХП Гоблин", { exact: true })
      await field.fill("+4")
      await field.press("Enter")
    })(),
  ])
  for (const page of [gm, player])
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("16")
  expect(commands.filter(type => type === "health.damage")).toHaveLength(2)
  expect(commands.filter(type => type === "health.heal")).toHaveLength(1)
  await rows(gm).getByLabel("Параметры Гоблин").click()
  await rows(gm).getByRole("button", { name: "Редактировать токен" }).click()
  const tokenForm = gm.getByRole("form", { name: "Карточка токена Гоблин" })
  await tokenForm.getByLabel("Текущие ХП", { exact: true }).fill("14")
  hp = 20
  revision++
  await gm.evaluate(data => {
    (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent("character", data)
  }, snapshot())
  await expect(gm.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("20")
  await expect(tokenForm.getByLabel("Текущие ХП", { exact: true })).toHaveValue("14")
  await tokenForm.getByRole("button", { name: "Сохранить карточку" }).click()
  await expect(gm.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("18")
  expect(hp).toBe(18)
  hp = 16
  revision++
  await gm.evaluate(data => {
    (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent("character", data)
  }, snapshot())
  await expect(player.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("16")
  // Both edits start from the same displayed HP; each difference is preserved.
  const gmHp = gm.getByLabel("ХП Гоблин", { exact: true })
  const playerHp = player.getByLabel("ХП Гоблин", { exact: true })
  await Promise.all([gmHp.fill("13"), playerHp.fill("20")])
  await Promise.all([gmHp.press("Enter"), playerHp.press("Enter")])
  for (const page of [gm, player])
    await expect(page.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("17")
  expect(hp).toBe(17)
  rateLimitNext = true
  const attemptsBeforeLimit = commandAttempts.length
  await playerHp.fill("-1")
  await playerHp.press("Enter")
  await expect(playerHp).toHaveValue("16")
  expect(commandAttempts).toHaveLength(attemptsBeforeLimit + 2)
  expect(commandAttempts.at(-1)).toBe(commandAttempts.at(-2))
  expect(hp).toBe(16)
  permitDamage = false
  armor = 18
  revision++
  await gm.evaluate(data => {
    (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent("character", data)
  }, snapshot())
  await expect(gm.getByLabel("КЗ Гоблин", { exact: true })).toHaveValue("18")
  const attemptsBeforeUnsupported = commandAttempts.length
  await gmHp.fill("-1")
  await gmHp.press("Enter")
  await expect(gm.getByRole("alert")).toContainText("недоступно в листе LSS")
  expect(commandAttempts).toHaveLength(attemptsBeforeUnsupported)
  permitDamage = true
  armor = 17
  revision++
  await gm.evaluate(data => {
    (
      window as Window & { __sendLssEvent: (type: string, value: unknown) => void }
    ).__sendLssEvent("character", data)
  }, snapshot())
  await expect(gm.getByLabel("КЗ Гоблин", { exact: true })).toHaveValue("17")
  await gm.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.includes("/pending/")) throw new Error("storage unavailable")
      return original.call(this, key, value)
    }
    Object.assign(window, {
      __restoreLssStorage: () => {
        Storage.prototype.setItem = original
      },
    })
  })
  const attemptsBeforeStorageFailure = commandAttempts.length
  await gmHp.fill("-1")
  await gmHp.press("Enter")
  await expect(gm.getByRole("alert")).toContainText("Команда не отправлена")
  expect(commandAttempts).toHaveLength(attemptsBeforeStorageFailure)
  await gm.evaluate(() =>
    (window as Window & { __restoreLssStorage: () => void }).__restoreLssStorage(),
  )
  await gm.evaluate(
    ({ characterId }) => {
      const send = (
        window as Window & { __sendLssEvent: (type: string, data: unknown) => void }
      ).__sendLssEvent
      send("roll", {
        id: "sheet-roll",
        characterId,
        roll: { record: { total: 23, meta: { kind: "initiative" }, visibility: "all" } },
      })
    },
    { characterId },
  )
  for (const page of [gm, player])
    await expect(page.getByLabel("Инициатива Гоблин", { exact: true })).toHaveValue(
      "23",
      { timeout: 10_000 },
    )
  await player.getByRole("button", { name: "Бросить инициативу Гоблин" }).click()
  for (const page of [gm, player])
    await expect(page.getByLabel("Инициатива Гоблин", { exact: true })).toHaveValue("19")
  expect(commands.at(-1)).toBe("initiative.roll")
  expect(JSON.stringify(scene.metadata)).not.toContain("mock-access")
  expect(JSON.stringify(scene.metadata)).not.toContain("mock-refresh")
  await gm.evaluate(async () => {
    const { store } = await import("/src/store.ts")
    await store.dispatch({ kind: "settings", patch: { playerEdit: "own" } })
  })
  await expect(player.getByLabel("ХП Гоблин", { exact: true })).toBeDisabled()
  const blocked = await player.evaluate(async () => {
    const OBR = (await import("/tests/browser/mock-obr.ts")).default
    const { LSS_COMMAND_CHANNEL } = await import("/src/lssProtocol.ts")
    return new Promise(resolve => {
      const stop = OBR.broadcast.onMessage(LSS_COMMAND_CHANNEL, event => {
        const data = event.data as {
          requestId?: string
          status?: string
          message?: string
        }
        if (data.requestId === "forged-request" && data.status === "error") {
          stop()
          resolve(data.message)
        }
      })
      void OBR.broadcast.sendMessage(
        LSS_COMMAND_CHANNEL,
        {
          type: "request",
          requestId: "forged-request",
          target: "Мастер",
          tokenId: "lss-goblin",
          action: { type: "health.damage", amount: 40 },
        },
        { destination: "ALL" },
      )
    })
  })
  expect(blocked).toContain("Нет доступа")
  expect(hp).toBe(16)
  loseNextResponse = true
  const commandCount = commands.length
  const recovered = await gm.evaluate(async () => {
    const OBR = (await import("/tests/browser/mock-obr.ts")).default
    const { LSS_COMMAND_CHANNEL } = await import("/src/lssProtocol.ts")
    return new Promise(resolve => {
      const stop = OBR.broadcast.onMessage(LSS_COMMAND_CHANNEL, event => {
        const data = event.data as { requestId?: string; status?: string }
        if (data.requestId === "retry-same-id" && data.status === "ok") {
          stop()
          resolve(true)
        }
      })
      const data = {
        type: "request",
        requestId: "retry-same-id",
        target: "Мастер",
        tokenId: "lss-goblin",
        action: { type: "health.damage", amount: 1 },
      }
      void OBR.broadcast.sendMessage(LSS_COMMAND_CHANNEL, data, { destination: "ALL" })
      void OBR.broadcast.sendMessage(LSS_COMMAND_CHANNEL, data, { destination: "ALL" })
    })
  })
  expect(recovered).toBe(true)
  expect(commands).toHaveLength(commandCount + 1)
  expect(hp).toBe(15)
  blockReceipt = true
  loseNextResponse = true
  const beforeLost = commandAttempts.length
  const uncertain = await gm.evaluate(async () => {
    const OBR = (await import("/tests/browser/mock-obr.ts")).default
    const { LSS_COMMAND_CHANNEL } = await import("/src/lssProtocol.ts")
    return new Promise(resolve => {
      const stop = OBR.broadcast.onMessage(LSS_COMMAND_CHANNEL, event => {
        const data = event.data as {
          requestId?: string
          status?: string
          message?: string
        }
        if (data.requestId === "lost-before-reload" && data.status === "error") {
          stop()
          resolve(data.message)
        }
      })
      void OBR.broadcast.sendMessage(
        LSS_COMMAND_CHANNEL,
        {
          type: "request",
          requestId: "lost-before-reload",
          target: "Мастер",
          tokenId: "lss-goblin",
          action: { type: "health.damage", amount: 2 },
        },
        { destination: "ALL" },
      )
    })
  })
  expect(uncertain).toContain("не подтверждён")
  expect(hp).toBe(13)
  expect(commandAttempts).toHaveLength(beforeLost + 1)
  await gm.setViewportSize({ width: 320, height: 900 })
  await gm.locator(".lss-connection summary").click()
  await expect(gm.getByText("Гоблин: урон 2")).toBeVisible()
  expect(
    await gm.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
  await gmHp.fill("-1")
  await gmHp.press("Enter")
  await expect(gm.getByRole("alert")).toContainText("ещё не подтверждено")
  expect(commandAttempts).toHaveLength(beforeLost + 1)
  blockReceipt = false
  await gm.reload()
  await startGm(gm, "Мастер")
  await expect(gm.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("13")
  await expect(player.getByLabel("ХП Гоблин", { exact: true })).toHaveValue("13")
  await expect
    .poll(() =>
      gm.evaluate(() => {
        const key = Object.keys(localStorage).find(key => key.includes("/pending/"))
        return key ? JSON.parse(localStorage.getItem(key) || "[]").length : 0
      }),
    )
    .toBe(0)
  expect(commandAttempts).toHaveLength(beforeLost + 1)
  await gm.locator(".lss-connection summary").click()
  await expect(gm.getByText(/Во время разрыва связи броски могли/)).toBeVisible()
  await gm.getByRole("button", { name: "Инициативу проверил" }).click()
  await expect(gm.getByText(/Во время разрыва связи броски могли/)).toHaveCount(0)
  await gm.evaluate(async () => {
    const { store } = await import("/src/store.ts")
    await store.dispatch({ kind: "settings", patch: { playerEdit: "all" } })
  })
  await expect(player.getByLabel("ХП Гоблин", { exact: true })).toBeEnabled()
  await gm.getByRole("button", { name: "Отключить LSS" }).click()
  await secondGm.locator(".lss-connection summary").click()
  await secondGm.getByRole("button", { name: "Отключить LSS" }).click()
  await player.getByLabel("ХП Гоблин", { exact: true }).fill("-2")
  await player.getByLabel("ХП Гоблин", { exact: true }).press("Enter")
  await expect(player.getByRole("alert")).toContainText("Нет соединения")
  expect(hp).toBe(13)
  expect(scene.errors).toEqual([])
})
