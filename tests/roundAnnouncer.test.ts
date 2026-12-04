// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { createRoundAnnouncer, ROUND_MODAL_ID } from "../src/roundAnnouncer"

vi.mock("@owlbear-rodeo/sdk", () => ({ default: {} }))

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

describe("round announcement", () => {
  afterEach(() => vi.useRealTimers())
  it("opens a centered pointer-transparent local view and closes it", async () => {
    vi.useFakeTimers()
    const sdk = {
      modal: { close: vi.fn(async () => undefined), open: vi.fn(async () => undefined) },
    }
    const announcer = createRoundAnnouncer(sdk as never)
    announcer.show(1, 2, true)
    await flush()
    expect(sdk.modal.open).toHaveBeenCalledOnce()
    expect(sdk.modal.open).toHaveBeenCalledWith(
      expect.objectContaining({
        id: ROUND_MODAL_ID,
        width: 310,
        height: 248,
        hideBackdrop: true,
        hidePaper: true,
        disablePointerEvents: true,
      }),
    )
    const options = sdk.modal.open.mock.calls[0][0] as unknown as { url: string }
    const url = new URL(options.url)
    expect(url.searchParams.get("from")).toBe("1")
    expect(url.searchParams.get("to")).toBe("2")
    expect(url.searchParams.get("intro")).toBe("1")
    await vi.advanceTimersByTimeAsync(4500)
    await flush()
    expect(sdk.modal.close).toHaveBeenCalledTimes(2)
    announcer.destroy()
  })

  it("discards stale requests when rounds change rapidly", async () => {
    const sdk = {
      modal: { close: vi.fn(async () => undefined), open: vi.fn(async () => undefined) },
    }
    const announcer = createRoundAnnouncer(sdk as never)
    announcer.show(1, 2, true)
    announcer.show(2, 3, true)
    await vi.waitFor(() => expect(sdk.modal.open).toHaveBeenCalledOnce())
    const options = sdk.modal.open.mock.calls[0][0] as unknown as { url: string }
    expect(new URL(options.url).searchParams.get("to")).toBe("3")
    announcer.destroy()
  })
})
