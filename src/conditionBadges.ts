import type { BoundingBox, Item, Path, Text } from "@owlbear-rodeo/sdk"
import { CONDITIONS } from "./conditions"
import { CONDITION_ICONS } from "./conditionIcons"
import { PREFIX, type ConditionEffect } from "./types"

export const CONDITION_HINT = `${PREFIX}/condition-hint`

const counterShape: Path["commands"] = [
  [0, 0, -6],
  [2, 6, -6, 6, 0],
  [2, 6, 6, 0, 6],
  [2, -6, 6, -6, 0],
  [2, -6, -6, 0, -6],
  [5],
]

/** Use the same pictograms as the dialog, drawn locally without remote assets. */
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
    const count = definition.id === "exhaustion" ? matches[0].level ?? 1 : matches.length
    const detail =
      definition.id === "exhaustion"
        ? `, уровень ${count}`
        : count > 1
          ? `, источников: ${count}`
          : ""
    const hintLabel = definition.name + detail
    const x = box.max.x + (13 + Math.floor(index / 4) * 25) * scale
    const y = box.min.y + (13 + (index % 4) * 25) * scale
    const badge = base(`condition-${definition.id}`, { x, y })
    const background: Path = {
      ...badge,
      metadata: { ...badge.metadata, [CONDITION_HINT]: hintLabel },
      description: hintLabel,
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
    const icon: Path = {
      ...base(`condition-icon-${definition.id}`, { x: x - 9 * scale, y: y - 9 * scale }),
      type: "PATH",
      scale: { x: 0.75 * scale, y: 0.75 * scale },
      zIndex: 1011,
      commands: CONDITION_ICONS[definition.id],
      fillRule: "nonzero",
      style: {
        fillColor: "#fff4db",
        fillOpacity: 0,
        strokeColor: "#fff4db",
        strokeOpacity: 1,
        strokeWidth: 2,
        strokeDash: [],
      },
    }
    items.push(background, icon)

    if (count === 1 && definition.id !== "exhaustion") return
    const countX = x + 8 * scale
    const countY = y + 8 * scale
    const countBackground: Path = {
      ...base(`condition-count-bg-${definition.id}`, { x: countX, y: countY }),
      type: "PATH",
      scale: { x: scale, y: scale },
      zIndex: 1012,
      commands: counterShape,
      fillRule: "nonzero",
      style: {
        fillColor: "#171b18",
        fillOpacity: 1,
        strokeColor: "#d8caa7",
        strokeOpacity: 1,
        strokeWidth: 0.9,
        strokeDash: [],
      },
    }
    const label = String(count)
    const countText: Text = {
      ...base(`condition-count-${definition.id}`, {
        x: countX - 6 * scale,
        y: countY - 5 * scale,
      }),
      type: "TEXT",
      scale: { x: scale, y: scale },
      zIndex: 1013,
      text: {
        plainText: label,
        richText: [{ type: "paragraph", children: [{ text: label }] }],
        type: "PLAIN",
        width: 12,
        height: 10,
        style: {
          fontFamily: "Roboto",
          fontWeight: 800,
          fontSize: label.length > 1 ? 7 : 9,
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
    items.push(countBackground, countText)
  })
  return items
}
