import { sheetId } from "./lssParticipants"
import type { Combatant } from "./types"

export function LssPauseNotice({
  row,
  onLocal,
}: {
  row: Combatant
  onLocal?: (characterId: string) => void
}) {
  const id = sheetId(row)
  if (!id || !row.lss?.paused) return null
  return (
    <div className="lss-pause">
      <strong>Синхронизация на паузе</strong>
      <span>Ждём возвращения листа в комнату LSS и обновления показателей.</span>
      {onLocal && (
        <>
          <button type="button" onClick={() => onLocal(id)}>
            Сделать локальным
          </button>
          <span>После этого связать карточку с листом можно только вручную.</span>
        </>
      )}
    </div>
  )
}
