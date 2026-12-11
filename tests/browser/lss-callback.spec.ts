import { expect, test } from "@playwright/test"

test("the callback clears the address and delivers the response only to its opener", async ({
  page,
  context,
}) => {
  await page.goto("/")
  const popupPromise = page.waitForEvent("popup")
  const messagePromise = page.evaluate(
    () =>
      new Promise(resolve => {
        window.addEventListener(
          "message",
          event => resolve({ origin: event.origin, data: event.data }),
          { once: true },
        )
        window.open("/lss-callback.html?code=test-code&state=test-state", "lss-test")
      }),
  )
  const popup = await popupPromise
  expect(await messagePromise).toEqual({
    origin: "http://127.0.0.1:4175",
    data: {
      type: "com.toaldo27.recombat/lss-oauth-callback",
      state: "test-state",
      code: "test-code",
    },
  })
  await expect(popup).toHaveURL("http://127.0.0.1:4175/lss-callback.html")
  const standalone = await context.newPage()
  await standalone.goto("/lss-callback.html?code=test-code&state=test-state")
  await expect(standalone.getByRole("status")).toContainText("Не удалось завершить")
  await expect(standalone).toHaveURL("http://127.0.0.1:4175/lss-callback.html")
})

test("the callback rejects duplicate parameters", async ({ page }) => {
  await page.goto("/")
  const popupPromise = page.waitForEvent("popup")
  await page.evaluate(() =>
    window.open("/lss-callback.html?code=one&code=two&state=test-state", "lss-test"),
  )
  const popup = await popupPromise
  await expect(popup.getByRole("status")).toContainText("Не удалось завершить")
  await expect(popup).toHaveURL("http://127.0.0.1:4175/lss-callback.html")
})

test("the public callback address explains its purpose before the integration is enabled", async ({
  page,
}) => {
  const response = await page.goto("/lss-callback.html")
  expect(response?.status()).toBe(200)
  await expect(page.getByRole("status")).toContainText("Страница возврата LSS готова")
})
