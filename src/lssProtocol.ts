import { PREFIX } from "./types"

/** Local-only status/control messages never contain LSS credentials. */
export const LSS_LOCAL_CONTROL = `${PREFIX}/lss-local-control/v1`
export const LSS_COMMAND_CHANNEL = `${PREFIX}/lss-commands/v1`

export type LssRequestedAction =
  | { type: "health.damage" | "health.heal" | "hp.temp.set"; amount: number }
  | { type: "initiative.roll"; intent?: "normal" | "advantage" | "disadvantage" }
