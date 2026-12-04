import type { BoundingBox, Item, Path, Text } from "@owlbear-rodeo/sdk"
import { CONDITIONS } from "./conditions"
import type { ConditionEffect } from "./types"

/** Local, non-interactive markers with the same abbreviations as the condition panel. */
export function conditionBadges(
  box: BoundingBox,
  effects: ConditionEffect[],
  base: (kind: string, position: Item["position"]) => Item,
): Item[] {
  const scale = Math.min(2.5, Math.max(0.35, box.width / 150))
  const items: Item[] = []
  const active = CONDITIONS.filter(condition =>
    effects.some(effect => effect.condition === condition.id),
  )
  active.forEach((definition, index) => {
    const matches = effects.filter(effect => effect.condition === definition.id)
    const x = box.max.x + (13 + Math.floor(index / 4) * 25) * scale
    const y = box.min.y + (13 + (index % 4) * 25) * scale
    const background: Path = {
      ...base(`condition-${definition.id}`, { x, y }),
      type: "PATH",
      scale: { x: scale, y: scale },
      zIndex: 1010,
      commands: [[0, -11, -11], [1, 11, -11], [1, 11, 11], [1, -11, 11], [5]],
      fillRule: "nonzero",
      style: {
        fillColor: definition.effect ? "#4e344d" : "#343329",
        fillOpacity: 0.96,
        strokeColor: definition.effect ? "#e3b2db" : "#e3d3ad",
        strokeOpacity: 1,
        strokeWidth: 1.5,
        strokeDash: [],
      },
    }
    const count = matches.length > 1 ? String(matches.length) : ""
    const level = definition.id === "exhaustion" ? String(matches[0].level ?? 1) : ""
    const label = definition.badge + (level || count)
    const text: Text = {
      ...base(`condition-label-${definition.id}`, {
        x: x - 11 * scale,
        y: y - 9 * scale,
      }),
      type: "TEXT",
      scale: { x: scale, y: scale },
      zIndex: 1011,
      text: {
        plainText: label,
        richText: [{ type: "paragraph", children: [{ text: label }] }],
        type: "PLAIN",
        width: 22,
        height: 18,
        style: {
          fontFamily: "Roboto",
          fontWeight: 800,
          fontSize: label.length > 3 ? 8 : 9,
          lineHeight: 1,
          textAlign: "CENTER",
          textAlignVertical: "MIDDLE",
          padding: 0,
          fillColor: "#fff4db",
          fillOpacity: 1,
          strokeColor: "#181713",
          strokeOpacity: 1,
          strokeWidth: 0.5,
        },
      },
    }
    items.push(background, text)
  })
  return items
}
