import OBR from "@owlbear-rodeo/sdk"
import { PREFIX, type Snapshot } from "./types"
import { tokenView } from "./tokenView"
import { openConditionWindow } from "./conditionWindowApi"

export const TOKEN_WINDOW_ID = `${PREFIX}/token-window`
export const SHEET_WINDOW_ID = `${PREFIX}/sheet-window`

/** Resolve the current link inside the modal. Never pass a session or sheet URL. */
export async function openSheetWindow(
  target: { tokenId: string } | { combatantId: string },
) {
  const url = new URL("token.html", document.baseURI)
  url.searchParams.set("tab", "sheet")
  if ("tokenId" in target) url.searchParams.set("token", target.tokenId)
  else url.searchParams.set("combatant", target.combatantId)
  await OBR.modal.open({ id: SHEET_WINDOW_ID, url: url.href, width: 1080, height: 880 })
}

export function openTokenDetails(
  snapshot: Snapshot,
  tokenId: string,
  open = openTokenWindow,
) {
  return tokenView(snapshot, tokenId)?.embed
    ? open(tokenId, "data", true)
    : open(tokenId, "data")
}

export async function openTokenWindow(
  tokenId: string,
  tab: "data" | "conditions" | "lss" | "sheet" = "data",
  wide = false,
): Promise<void> {
  if (tab === "conditions") return openConditionWindow({ tokenId })
  if (tab === "sheet") return openSheetWindow({ tokenId })
  const url = new URL("token.html", document.baseURI)
  url.searchParams.set("token", tokenId)
  url.searchParams.set("tab", tab)
  await OBR.modal.open({
    id: TOKEN_WINDOW_ID,
    url: url.href,
    width: tab === "lss" ? 460 : wide ? 1080 : 560,
    ...(tab === "data" ? { hidePaper: true } : {}),
    height: tab === "lss" ? 526 : 820,
  })
}
