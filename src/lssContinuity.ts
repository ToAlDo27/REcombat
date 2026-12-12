type Storage = Pick<globalThis.Storage, "getItem" | "setItem">
type State = { seen: boolean; gap: boolean }

/** LSS cannot replay manual rolls that happened while its stream was offline. */
export class LssContinuity {
  private readonly key: string
  private memory: State = { seen: false, gap: false }

  constructor(
    sessionKey: string,
    roomId: string,
    private readonly storage: Storage = localStorage,
  ) {
    this.key = `${sessionKey}/continuity/${roomId.toLowerCase()}`
  }

  read(): State {
    try {
      const parsed: unknown = JSON.parse(this.storage.getItem(this.key) ?? "null")
      if (
        parsed &&
        typeof parsed === "object" &&
        "seen" in parsed &&
        "gap" in parsed &&
        typeof parsed.seen === "boolean" &&
        typeof parsed.gap === "boolean"
      )
        return { seen: parsed.seen, gap: parsed.gap }
    } catch {
      /* Keep the in-memory warning if browser storage is unavailable. */
    }
    return this.memory
  }

  private write(state: State) {
    this.memory = state
    try {
      this.storage.setItem(this.key, JSON.stringify(state))
    } catch {
      /* Retain it in memory. */
    }
  }

  connected() {
    const current = this.read()
    this.write({ seen: true, gap: current.gap || current.seen })
  }

  disconnected() {
    const current = this.read()
    if (current.seen) this.write({ ...current, gap: true })
  }

  acknowledge() {
    this.write({ ...this.read(), gap: false })
  }
}
