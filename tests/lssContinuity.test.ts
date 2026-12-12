// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest"
import { LssContinuity } from "../src/lssContinuity"

beforeEach(() => localStorage.clear())

it("keeps a possible missed-roll warning across reconnects and reloads until reviewed", () => {
  const first = new LssContinuity("gm", "room", localStorage)
  expect(first.read().gap).toBe(false)
  first.connected()
  expect(first.read().gap).toBe(false)
  first.disconnected()
  expect(first.read().gap).toBe(true)
  const reloaded = new LssContinuity("gm", "room", localStorage)
  reloaded.connected()
  expect(reloaded.read().gap).toBe(true)
  reloaded.acknowledge()
  expect(first.read().gap).toBe(false)
  reloaded.disconnected()
  expect(first.read().gap).toBe(true)
  expect(new LssContinuity("gm", "other-room", localStorage).read().gap).toBe(false)
})
