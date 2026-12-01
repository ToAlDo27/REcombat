import type { Item, Path, Text } from "@owlbear-rodeo/sdk"
import { localOverlays, type OverlayTools } from "./localOverlays"
import type { ClashView } from "./clashScene"

const rect = (x: number, y: number, w: number, h: number): Path["commands"] => [
  [0, x, y],
  [1, x + w, y],
  [1, x + w, y + h],
  [1, x, y + h],
  [5],
]
// Coordinates in one badge's design space. The same scale applies to digits and metal.
const shield: Path["commands"] = [
  [0, 0, -13],
  [1, 13, -9],
  [1, 12, 2],
  [2, 11, 10, 0, 16],
  [2, -11, 10, -12, 2],
  [1, -13, -9],
  [5],
]
const bang: Path["commands"] = [
  [0, -5, -16],
  [2, 0, -19, 5, -16],
  [1, 2.4, 3],
  [2, 0, 5, -2.4, 3],
  [5],
  [0, -3.3, 9],
  [2, -3.3, 5, 0, 5],
  [2, 3.3, 5, 3.3, 9],
  [2, 3.3, 13, 0, 13],
  [2, -3.3, 13, -3.3, 9],
  [5],
]
async function badges(view: ClashView, tools: OverlayTools) {
  const groups = await Promise.all(
    view.rows.map(async row => {
      const { item, values } = row
      const active = item.id === view.activeId
      if (row.hiddenStats && !active) return []
      const box = await tools.getBounds(item)
      const scale = Math.min(2.5, Math.max(0.35, box.width / 150))
      const items: Item[] = []
      function path(
        kind: string,
        x: number,
        y: number,
        commands: Path["commands"],
        fill: string,
        line: string,
        strokeWidth: number,
        z: number,
        opacity = 1,
      ) {
        const shape: Path = {
          ...tools.base(view, item, kind, { x, y }),
          type: "PATH",
          scale: { x: scale, y: scale },
          zIndex: z,
          commands,
          fillRule: "nonzero",
          style: {
            fillColor: fill,
            fillOpacity: opacity,
            strokeColor: line,
            strokeOpacity: opacity,
            strokeWidth,
            strokeDash: [],
          },
        }
        items.push(shape)
      }
      function text(
        kind: string,
        value: string,
        x: number,
        y: number,
        width: number,
        height: number,
        size: number,
      ) {
        const label: Text = {
          ...tools.base(view, item, kind, {
            x: x - (width * scale) / 2,
            y: y - (height * scale) / 2,
          }),
          type: "TEXT",
          scale: { x: scale, y: scale },
          zIndex: 1020,
          text: {
            plainText: value,
            richText: [{ type: "paragraph", children: [{ text: value }] }],
            type: "PLAIN",
            width,
            height,
            style: {
              fontFamily: "Roboto",
              fontWeight: 800,
              fontSize: size,
              lineHeight: 1,
              textAlign: "CENTER",
              textAlignVertical: "MIDDLE",
              padding: 0,
              fillColor: "#ffffff",
              fillOpacity: 1,
              strokeColor: "#14202c",
              strokeOpacity: 1,
              strokeWidth: 1.6,
            },
          },
        }
        items.push(label)
      }
      if (!row.hiddenStats) {
        const x = box.center.x - 13 * scale,
          y = box.max.y + 9 * scale
        const fraction =
          values.hp !== null && values.maxHp !== null && values.maxHp > 0
            ? Math.max(0, Math.min(1, values.hp / values.maxHp))
            : null
        const critical = fraction !== null && fraction < 0.1
        const track = rect(-49, -8, 98, 16)
        if (critical)
          path("critical-glow", x, y, track, "#ff2929", "#ff3232", 8, 1000, 0.28)
        path(
          "hp-track",
          x,
          y,
          track,
          critical ? "#5c1119" : "#17232d",
          critical ? "#ff5b56" : "#9aaeb0",
          1.4,
          1001,
        )
        if (fraction !== null && fraction > 0)
          path(
            "hp-fill",
            x,
            y,
            rect(-48, -7, 96 * fraction, 14),
            critical ? "#ff453c" : "#31845f",
            "#ffffff",
            0,
            1002,
          )
        const temp = values.tempHp ?? 0
        if (temp > 0 && values.maxHp !== null && values.maxHp > 0) {
          // A separate strip inside the bar stays visible even when base HP is full.
          path(
            "temp-hp-fill",
            x,
            y,
            rect(-48, -7, 96 * Math.min(1, temp / values.maxHp), 4),
            "#58c9ff",
            "#58c9ff",
            0,
            1003,
          )
        }
        const health =
          (values.hp ?? "—") + "/" + (values.maxHp ?? "—") + (temp > 0 ? " +" + temp : "")
        text("hp-value", health, x, y, 96, 16, Math.min(13, 145 / health.length))
        const sx = x + 66 * scale
        path("shield", sx, y, shield, "#607180", "#e0e6ea", 1.6, 1003)
        path(
          "shield-facet",
          sx,
          y,
          [[0, 0, -11], [1, 11, -8], [1, 10, 2], [2, 9, 8, 0, 13], [5]],
          "#354554",
          "#354554",
          0,
          1004,
        )
        const armor =
          values.ac !== null &&
          Number.isInteger(values.ac) &&
          values.ac >= 0 &&
          values.ac <= 40
            ? String(values.ac)
            : "—"
        text("shield-value", armor, sx, y - 0.8 * scale, 24, 17, 14)
      }
      if (active) {
        const x = box.center.x,
          y = box.min.y - 12 * scale
        path("turn-aura", x, y, bang, "#ffbc17", "#ff9c00", 11, 1005, 0.19)
        path("turn-flame", x, y, bang, "#ffcd32", "#ffa900", 5, 1006, 0.65)
        path("turn-mark", x, y, bang, "#fff261", "#784807", 1.4, 1007)
      }
      return items
    }),
  )
  return groups.flat()
}
export const createClashBadges = () =>
  localOverlays("com.toaldo27.recombat/clash-badge", badges)
