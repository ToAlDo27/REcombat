import { expect, test, type BrowserContext } from "@playwright/test"
import { createHash } from "node:crypto"

const origin = "https://toaldo27.github.io"
const redirect = origin + "/REcombat/lss-callback.html"
const actionUrl = origin + "/REcombat/?client=GM&role=GM"

// Serve the local test build and its callback at the registered origin in this isolated context.
async function serveTracker(context: BrowserContext, baseURL: string) {
  await context.route(origin + "/**", async route => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace(/^\/REcombat\//u, "/") + url.search
    const response = await context.request.get(new URL(path, baseURL).href)
    await route.fulfill({ response })
  })
}

test("the GM can start authorization without typing an ID and retry after closing the popup", async ({
  page,
  context,
  baseURL,
}) => {
  await serveTracker(context, baseURL!)
  await context.route("https://longstoryshort.app/oauth/authorize/**", route =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Mock LSS authorization</title>",
    }),
  )
  const externalId = "a18cd2" + "b".repeat(58)
  await page.goto(actionUrl + "&room=" + externalId)
  await page.locator(".lss-connection summary").click()
  await expect(page.getByText("Recombat-A18CD2", { exact: true })).toBeVisible()
  await expect(page.getByRole("link", { name: /Настройки комнаты/ })).toHaveCount(0)
  const connect = page.getByRole("button", { name: "Подключить LSS" })
  const states = new Set<string>()
  for (let attempt = 0; attempt < 2; attempt++) {
    const opened = context.waitForEvent("page")
    await connect.click()
    const popup = await opened
    await popup.waitForURL(/longstoryshort\.app\/oauth\/authorize/u)
    const url = new URL(popup.url())
    expect(url.searchParams.get("client_id")).toBe("recombat")
    expect(url.searchParams.get("redirect_uri")).toBe(redirect)
    expect(url.searchParams.get("scope")).toBe("room:read room:command")
    expect(url.searchParams.get("ext_room_id")).toBe(externalId)
    expect(url.searchParams.get("room_name")).toBe("Recombat-A18CD2")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(url.searchParams.get("state")).toMatch(/^[a-z\d_-]{43}$/iu)
    expect(url.searchParams.has("code_verifier")).toBe(false)
    states.add(url.searchParams.get("state")!)
    await popup.close()
    await expect(page.getByRole("alert")).toContainText("Окно LSS закрыто")
    await expect(connect).toBeEnabled()
  }
  expect(states.size).toBe(2)
})

test("an embedded tracker completes PKCE through the registered callback and reconnects to the same room", async ({
  page,
  context,
  baseURL,
}) => {
  const roomId = "654000000000000000000001"
  await serveTracker(context, baseURL!)
  await page.route("https://table.example/**", route =>
    route.fulfill({
      contentType: "text/html",
      body: `<iframe title="REcombat" src="${actionUrl}"></iframe>`,
    }),
  )
  let authorization: URL | undefined
  await context.route("https://longstoryshort.app/oauth/authorize/**", route => {
    authorization = new URL(route.request().url())
    return route.fulfill({
      contentType: "text/html",
      body: "<title>Mock consent</title>",
    })
  })
  const requests: Record<string, string>[] = []
  await context.route("https://api.longstoryshort.app/oauth/token", async route => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-headers": "content-type,accept",
          "access-control-allow-methods": "POST,OPTIONS",
        },
      })
    requests.push(route.request().postDataJSON())
    return route.fulfill({
      headers: { "access-control-allow-origin": origin },
      json: {
        access_token: "fake-access",
        refresh_token: "fake-refresh",
        token_type: "Bearer",
        expires_in: 900,
        room_id: roomId,
        room_code: "ABC123",
        scope: "room:read room:command",
      },
    })
  })
  await page.goto("https://table.example/")
  const frame = page.frameLocator('iframe[title="REcombat"]')
  await frame.locator(".lss-connection summary").click()
  const automatic = frame.getByRole("checkbox", { name: /Автоматически добавлять/ })
  const sharing = frame.getByRole("checkbox", { name: /Показывать код игрокам/ })
  await expect(automatic).toBeChecked()
  await expect(sharing).toBeChecked()
  const start = async (name: string) => {
    const opened = context.waitForEvent("page")
    await frame.getByRole("button", { name, exact: true }).click()
    const popup = await opened
    await popup.waitForURL(/longstoryshort\.app\/oauth\/authorize/u)
    return popup
  }
  const popup = await start("Подключить LSS")
  const params = authorization!.searchParams
  expect(params.get("client_id")).toBe("recombat")
  expect(params.get("redirect_uri")).toBe(redirect)
  expect(params.has("room_id")).toBe(false)
  expect(params.get("room_name")).toBe("Recombat-MOCKRO")
  expect(params.get("ext_room_id")).toBe("mock-room")
  const callback = new URL(redirect)
  callback.searchParams.set("code", "fake-code")
  callback.searchParams.set("state", params.get("state")!)
  await popup.evaluate(url => location.assign(url), callback.href)
  await expect(frame.getByText("ABC123")).toBeVisible()
  await expect(frame.getByText("Recombat-MOCKRO", { exact: true })).toBeVisible()
  const settings = frame.getByRole("link", { name: /Настройки комнаты/ })
  await expect(settings).toHaveAttribute(
    "href",
    "https://longstoryshort.app/iframe/room/?code=ABC123",
  )
  await expect(settings).toHaveAttribute("rel", "noopener noreferrer")
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({
    client_id: "recombat",
    grant_type: "authorization_code",
    code: "fake-code",
    redirect_uri: redirect,
  })
  expect(createHash("sha256").update(requests[0].code_verifier).digest("base64url")).toBe(
    params.get("code_challenge"),
  )
  await page.reload()
  await frame.locator(".lss-connection summary").click()
  await expect(frame.getByText("ABC123")).toBeVisible()
  await expect(automatic).toBeChecked()
  await expect(sharing).toBeChecked()
  const retry = await start("Подключить заново")
  expect(authorization!.searchParams.get("room_id")).toBe(roomId)
  expect(authorization!.searchParams.get("ext_room_id")).toBe("mock-room")
  expect(authorization!.searchParams.get("room_name")).toBe(params.get("room_name"))
  expect(authorization!.searchParams.get("room_name")).not.toContain("ABC123")
  const denied = new URL(redirect)
  denied.searchParams.set("state", authorization!.searchParams.get("state")!)
  denied.searchParams.set("error", "access_denied")
  await retry.evaluate(url => location.assign(url), denied.href)
  await expect(frame.getByRole("alert")).toContainText("не подтверждён")
  await expect(frame.getByText("ABC123")).toBeVisible()
  expect(requests).toHaveLength(1)
  await frame.getByRole("button", { name: "Отключить LSS" }).click()
  await expect(frame.getByRole("button", { name: "Подключить LSS" })).toBeEnabled()
})

test("the narrow panel explains an unregistered origin before asking for consent", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 900 })
  await page.goto("/?client=GM&role=GM")
  await page.locator(".lss-connection summary").click()
  await expect(page.locator(".lss-connection input:not([type=checkbox])")).toHaveCount(0)
  await expect(page.locator(".lss-connection input[type=checkbox]")).toHaveCount(2)
  await page.getByRole("button", { name: "Подключить LSS" }).click()
  await expect(page.getByRole("alert")).toContainText(
    "С этого адреса подключить LSS нельзя",
  )
  expect(context.pages()).toHaveLength(1)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true)
})
