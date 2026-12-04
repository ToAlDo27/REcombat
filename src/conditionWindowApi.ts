import OBR from "@owlbear-rodeo/sdk"
import { PREFIX } from "./types"

export const CONDITION_WINDOW_ID = `${PREFIX}/conditions-window`

/** Use Owlbear's own modal: the tracker popover is too narrow for this editor. */
export async function openConditionWindow(target?: {
  tokenId?: string
  combatantId?: string
}): Promise<void> {
  const url = new URL("conditions.html", document.baseURI)
  if (target?.tokenId) url.searchParams.set("token", target.tokenId)
  if (target?.combatantId) url.searchParams.set("combatant", target.combatantId)
  await OBR.modal.open({
    id: CONDITION_WINDOW_ID,
    url: url.href,
    width: 900,
    height: 900,
  })
}
