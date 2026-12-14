import { PREFIX } from "./types"
import type { LssConditionAction } from "./lssConditions"

/** Local-only status/control messages never contain LSS credentials. */
export const LSS_LOCAL_CONTROL = `${PREFIX}/lss-local-control/v1`
export const LSS_COMMAND_CHANNEL = `${PREFIX}/lss-commands/v1`
/** Ephemeral room invitation only. OAuth and character data never use this channel. */
export const LSS_INVITATION = `${PREFIX}/lss-invitation/v1`

export type LssRequestedAction =
  | LssConditionAction
  | { type: "health.damage" | "health.heal" | "hp.temp.set"; amount: number }
  | { type: "initiative.roll"; intent?: "normal" | "advantage" | "disadvantage" }
