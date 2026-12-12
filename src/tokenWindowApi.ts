import OBR from "@owlbear-rodeo/sdk"
import { PREFIX } from "./types"
import { openConditionWindow } from "./conditionWindowApi"

export const TOKEN_WINDOW_ID = `${PREFIX}/token-window`

/** A dedicated modal keeps token editing available with the tracker closed. */
export async function openTokenWindow(
  tokenId: string,
  tab: "data" | "conditions" | "lss" = "data",
): Promise<void> {
  if (tab === "conditions") return openConditionWindow({ tokenId })
  const url = new URL("token.html", document.baseURI)
  url.searchParams.set("token", tokenId)
  url.searchParams.set("tab", tab)
  await OBR.modal.open({
    id: TOKEN_WINDOW_ID,
    url: url.href,
    width: tab === "lss" ? 460 : 560,
    height: tab === "lss" ? 526 : 820,
  })
}
