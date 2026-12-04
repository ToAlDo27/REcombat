import { expect, test, type Page } from "@playwright/test"

async function sample(page: Page, x: number, y: number) {
  const screenshot = await page.screenshot()
  return page.evaluate(
    async ({ data, x, y }) => {
      const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0))
      const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext("2d")!
      context.drawImage(image, 0, 0)
      return Array.from(context.getImageData(x, y, 1, 1).data)
    },
    { data: screenshot.toString("base64"), x, y },
  )
}

for (const scheme of ["light", "dark"] as const) {
  test(`round animation remains transparent over Owlbear in ${scheme} system mode`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 600, height: 500 })
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto("/tests/browser/round-host.html")
    const frame = page.frameLocator('iframe[title="Round announcement"]')
    await expect(frame.locator("#next")).toHaveText("2")
    await frame.locator(".round-banner").evaluate(element => {
      for (const animation of element.getAnimations({ subtree: true })) {
        animation.pause()
        animation.currentTime = 500
      }
    })
    expect(await sample(page, 85, 85)).toEqual(await sample(page, 40, 40))
    await page.screenshot({ path: `test-results/round-${scheme}.png` })
  })
}

test("round numbers move from the previous round to the next and respect reduced motion", async ({
  page,
}) => {
  await page.goto("/tests/browser/round-host.html")
  const frame = page.frameLocator('iframe[title="Round announcement"]')
  const banner = frame.locator(".round-banner")
  await expect(frame.locator("#previous")).toHaveText("1")
  await expect(frame.locator("#next")).toHaveText("2")
  const at = (time: number) =>
    banner.evaluate((element, time) => {
      for (const animation of element.getAnimations({ subtree: true })) {
        animation.pause()
        animation.currentTime = time
      }
    }, time)
  await at(500)
  await expect(frame.locator("#previous")).toHaveCSS("opacity", "1")
  await expect(frame.locator("#next")).toHaveCSS("opacity", "0")
  await at(800)
  const positions = await banner.evaluate(element => {
    const previous = getComputedStyle(element.querySelector("#previous")!)
    const next = getComputedStyle(element.querySelector("#next")!)
    return [
      new DOMMatrixReadOnly(previous.transform).m42,
      new DOMMatrixReadOnly(next.transform).m42,
    ]
  })
  expect(positions[0]).toBeGreaterThan(0)
  expect(positions[1]).toBeLessThan(0)
  await at(1600)
  await expect(frame.locator("#previous")).toHaveCSS("opacity", "0")
  await expect(frame.locator("#next")).toHaveCSS("opacity", "1")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await expect(frame.locator("#previous")).toBeHidden()
  await expect(frame.locator("#next")).toHaveCSS("opacity", "1")
})
