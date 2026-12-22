import type { Metadata } from "@owlbear-rodeo/sdk"
import { PREFIX, type Operation } from "../src/types"

/** A GM previously chose the shared register for this scene. */
export function sharedRegister(): Metadata {
  const operation: Operation = {
    kind: "settings",
    schema: 1,
    actorId: "gm",
    idempotencyId: "shared-register",
    clock: 1,
    patch: { gmMode: false },
  }
  return { [`${PREFIX}/op/${operation.idempotencyId}`]: operation }
}
