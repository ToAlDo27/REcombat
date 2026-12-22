import type { BoundingBox, Item, Path, Text } from "@owlbear-rodeo/sdk"
import type { CombatEstimate, TemporaryAc } from "./types"
import { isCriticalHp } from "./visibility"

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

export function tokenBadges(
  box: BoundingBox,
  values: {
    hp: number | null
    maxHp: number | null
    ac: number | null
    tempHp?: number | null
    temporaryAc?: TemporaryAc | null
  },
  showHp: boolean,
  showAc: boolean,
  active: boolean,
  base: (kind: string, position: Item["position"]) => Item,
  barOnly = false,
  estimate?: CombatEstimate,
): Item[] {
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
      ...base(kind, { x, y }),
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
    fillColor = "#ffffff",
    strokeColor = "#14202c",
  ) {
    const label: Text = {
      ...base(kind, {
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
          fillColor,
          fillOpacity: 1,
          strokeColor,
          strokeOpacity: 1,
          strokeWidth: 1.6,
        },
      },
    }
    items.push(label)
  }
  if (showHp || showAc) {
    const x = barOnly && !showAc ? box.center.x : box.center.x - 13 * scale,
      y = box.max.y + 9 * scale
    if (showHp) {
      const fraction =
        values.hp !== null && values.maxHp !== null && values.maxHp > 0
          ? Math.max(0, Math.min(1, values.hp / values.maxHp))
          : null
      const critical = isCriticalHp(fraction)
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
      if (!barOnly && temp > 0 && values.maxHp !== null && values.maxHp > 0) {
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
        (values.hp ?? "—") +
        "/" +
        (values.maxHp ?? "—") +
        (values.hp !== null && values.tempHp === null
          ? " +?"
          : temp > 0
            ? " +" + temp
            : "")
      if (!barOnly)
        text("hp-value", health, x, y, 96, 16, Math.min(13, 145 / health.length))
      else if (estimate?.hp !== undefined) {
        const guessedHp = "≈" + estimate.hp
        text(
          "hp-estimate",
          guessedHp,
          x,
          y,
          96,
          16,
          Math.min(13, 125 / guessedHp.length),
          "#ffe3a2",
          "#2d2114",
        )
      }
    }
    if (showAc) {
      const sx = showHp ? x + 66 * scale : box.center.x
      const guessed = barOnly && estimate?.ac !== undefined
      const effect =
        !guessed && values.temporaryAc && values.temporaryAc.remaining > 0
          ? values.temporaryAc
          : null
      path(
        "shield",
        sx,
        y,
        shield,
        guessed ? "#94703b" : effect ? "#2375c4" : "#607180",
        guessed ? "#f7d58a" : effect ? "#a8dcff" : "#e0e6ea",
        1.6,
        1003,
      )
      path(
        "shield-facet",
        sx,
        y,
        [[0, 0, -11], [1, 11, -8], [1, 10, 2], [2, 9, 8, 0, 13], [5]],
        guessed ? "#573c20" : effect ? "#134582" : "#354554",
        guessed ? "#573c20" : effect ? "#134582" : "#354554",
        0,
        1004,
      )
      const ac = effect?.value ?? values.ac
      const armor =
        ac !== null && Number.isInteger(ac) && ac >= 0 && ac <= 40 ? String(ac) : "—"
      if (guessed) {
        const label = "≈" + estimate!.ac
        text(
          "shield-estimate",
          label,
          sx,
          y - 0.8 * scale,
          24,
          17,
          Math.min(13, 36 / label.length),
          "#ffe3a2",
          "#2d2114",
        )
      } else text("shield-value", armor, sx, y - 0.8 * scale, 24, 17, 14)
    }
  }
  if (active) {
    const x = box.center.x,
      y = box.min.y - 12 * scale
    path("turn-aura", x, y, bang, "#ffbc17", "#ff9c00", 11, 1005, 0.19)
    path("turn-flame", x, y, bang, "#ffcd32", "#ffa900", 5, 1006, 0.65)
    path("turn-mark", x, y, bang, "#fff261", "#784807", 1.4, 1007)
  }
  return items
}
