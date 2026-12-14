import { expect, type Frame, type Page } from "@playwright/test"
import type { Modal } from "@owlbear-rodeo/sdk"

export async function installModalHost(page: Page) {
  await page.exposeFunction("__obrOpenModal", async (modal: Modal) => {
    await page.evaluate(modal => {
      for (const old of document.querySelectorAll<HTMLIFrameElement>(
        "iframe[data-obr-modal]",
      ))
        if (old.dataset.obrModal === modal.id) old.remove()
      const frame = document.createElement("iframe")
      frame.dataset.obrModal = modal.id
      frame.title = "Owlbear extension modal"
      const url = new URL(modal.url, location.href)
      const query = new URLSearchParams(location.search)
      for (const key of ["client", "role"])
        if (query.has(key)) url.searchParams.set(key, query.get(key)!)
      frame.src = url.href
      frame.width = String(modal.width ?? 560)
      frame.height = String(modal.height ?? 820)
      frame.style.maxWidth = "100vw"
      frame.style.border = "0"
      document.body.append(frame)
    }, modal)
  })
  await page.exposeFunction("__obrCloseModal", async (id: string) => {
    await page.evaluate(id => {
      for (const frame of document.querySelectorAll<HTMLIFrameElement>(
        "iframe[data-obr-modal]",
      ))
        if (frame.dataset.obrModal === id) frame.remove()
    }, id)
  })
}

export async function modalFrame(
  page: Page,
  tab: "data" | "conditions" | "lss" | "sheet",
): Promise<Frame> {
  const matches = (frame: Frame) => {
    const url = new URL(frame.url(), "http://127.0.0.1:4175")
    return tab === "conditions"
      ? url.pathname === "/conditions.html"
      : url.pathname === "/token.html" && url.searchParams.get("tab") === tab
  }
  await expect.poll(() => page.frames().some(matches)).toBe(true)
  return page.frames().find(matches)!
}
