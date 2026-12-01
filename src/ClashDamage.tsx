import OBR from "@owlbear-rodeo/sdk"
import { submitEdits } from "./clashEdits"
import type { ClashView } from "./clashScene"
import { DamageForm } from "./DamageForm"

export function ClashDamage({ view, marked }: { view: ClashView; marked: string[] }) {
  return (
    <DamageForm
      markedCount={marked.length}
      onApply={async (value, fromMap) => {
        const ids = [
          ...new Set(fromMap ? (await OBR.player.getSelection()) ?? [] : marked),
        ]
        if (!ids.length)
          throw new Error(
            fromMap ? "Выделите токены на карте Owlbear." : "Отметьте цели в таблице.",
          )
        if (
          !ids.every(id => view.rows.some(row => row.item.id === id && !row.hiddenStats))
        )
          throw new Error("Выберите только участников CLASH с доступными ХП.")
        await submitEdits(
          ids.map(id => ({ id, field: "damage", value })),
          view,
        )
        return ids.length
      }}
    />
  )
}
