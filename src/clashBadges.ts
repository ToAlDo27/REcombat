import { localOverlays, type OverlayTools } from "./localOverlays"
import type { ClashView } from "./clashScene"
import { tokenBadges } from "./tokenBadges"

async function badges(view: ClashView, tools: OverlayTools) {
  const groups = await Promise.all(
    view.rows.map(async row => {
      const active = row.item.id === view.activeId
      if (row.hiddenStats && !active) return []
      const box = await tools.getBounds(row.item)
      return tokenBadges(
        box,
        row.values,
        !row.hiddenStats,
        !row.hiddenStats,
        active,
        (kind, position) => tools.base(view, row.item, kind, position),
      )
    }),
  )
  return groups.flat()
}
export const createClashBadges = () =>
  localOverlays("com.toaldo27.recombat/clash-badge", badges)
