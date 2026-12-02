import OBR, { type Player } from "@owlbear-rodeo/sdk"
import { fields, parseInput, saveEdits, type Edit, type ClashView } from "./clashScene"

const request = "com.toaldo27.recombat/clash-edit"
const receipt = request + "/result"
type Member = Pick<Player, "id" | "connectionId" | "role">
function members(view: ClashView): Member[] {
  return view.actor ? [view.actor, ...view.party] : []
}
function writer(view: ClashView) {
  return members(view).sort(
    (a, b) =>
      a.role.localeCompare(b.role) || a.connectionId.localeCompare(b.connectionId),
  )[0]?.connectionId
}
interface Request {
  id: string
  target: string
  edits: Edit[]
  sent: number
}

// The SDK replaces an item's metadata object when updating one of its keys.
// Route register edits through one background document and re-read on every commit.
let outgoing = Promise.resolve()
export function submitEdits(edits: Edit[], view: ClashView) {
  const result = outgoing.then(() => sendEdits(edits, view))
  outgoing = result.catch(() => undefined)
  return result
}
async function sendEdits(edits: Edit[], view: ClashView) {
  const target = writer(view)
  if (!view.ready || !target) throw new Error("Сцена недоступна.")
  const id = crypto.randomUUID()
  await new Promise<void>((resolve, reject) => {
    const stop = OBR.broadcast.onMessage(receipt, event => {
      const ack = event.data as { id?: string; error?: string } | null
      if (event.connectionId !== target || ack?.id !== id) return
      cleanup()
      if (ack.error) reject(new Error(String(ack.error)))
      else resolve()
    })
    const timer = setTimeout(() => {
      cleanup()
      reject(
        new Error("Нет подтверждения записи. Проверьте ячейку и подключение к комнате."),
      )
    }, 8000)
    function cleanup() {
      clearTimeout(timer)
      stop()
    }
    void OBR.broadcast
      .sendMessage(
        request,
        { id, target, edits, sent: Date.now() },
        { destination: "ALL" },
      )
      .catch(cause => {
        cleanup()
        reject(cause)
      })
  })
}
export function listenForEdits(current: () => ClashView) {
  let queue = Promise.resolve()
  return OBR.broadcast.onMessage(request, event => {
    const data = event.data as Request | undefined
    const atArrival = current()
    if (
      !data ||
      !atArrival.ready ||
      data.target !== atArrival.actor?.connectionId ||
      writer(atArrival) !== data.target
    )
      return
    const scene = atArrival.sceneKey
    queue = queue
      .then(async () => {
        let error = ""
        try {
          const view = current()
          const sender = members(view).find(
            person => person.connectionId === event.connectionId,
          )
          if (
            !sender ||
            view.sceneKey !== scene ||
            writer(view) !== data.target ||
            !Number.isFinite(data.sent) ||
            Date.now() - data.sent > 8000
          )
            throw new Error("Состав комнаты изменился. Повторите ввод.")
          if (!Array.isArray(data.edits) || !data.edits.length)
            throw new Error("Пустая правка.")
          for (const edit of data.edits) {
            const row = view.rows.find(r => r.item.id === edit.id)
            if (
              (edit.field !== "damage" &&
                edit.field !== "heal" &&
                !fields.includes(edit.field)) ||
              typeof edit.value !== "number"
            )
              throw new Error("Некорректное поле.")
            parseInput(edit.field, String(edit.value))
            if (!row) throw new Error("Токен вышел из боя.")
            if (sender.role !== "GM") {
              const ally =
                row.item.createdUserId === sender.id ||
                members(view).some(
                  p => p.role === "PLAYER" && p.id === row.item.createdUserId,
                )
              if (
                !row.item.visible ||
                view.room["com.battle-system.clash/setting_hideall"] === true ||
                (edit.field !== "initiative" &&
                  !ally &&
                  view.room["com.battle-system.clash/setting_hide_enemy_info"] === true)
              )
                throw new Error("Строка недоступна.")
            }
          }
          if (typeof data.id !== "string" || !data.id || data.id.length > 64)
            throw new Error("Некорректный идентификатор записи.")
          await saveEdits(data.edits, view, data.id)
        } catch (cause) {
          error =
            cause instanceof Error ? cause.message : "Не удалось сохранить значения."
        }
        await OBR.broadcast.sendMessage(
          receipt,
          { id: data.id, error },
          { destination: "ALL" },
        )
      })
      .catch(() => undefined)
  })
}
