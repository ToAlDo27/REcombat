import { useRef, useState } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { submitEdits } from "./clashEdits"
import { parseInput, type ClashView } from "./clashScene"

export function ClashDamage({ view, marked }: { view: ClashView; marked: string[] }) {
  const [amount, setAmount] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const sending = useRef(false)
  async function apply(fromMap: boolean) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError("")
    setMessage("")
    try {
      const value = parseInput("damage", amount)
      const ids = [...new Set(fromMap ? (await OBR.player.getSelection()) ?? [] : marked)]
      if (!ids.length)
        throw new Error(
          fromMap ? "Выделите токены на карте Owlbear." : "Отметьте цели в таблице.",
        )
      if (!ids.every(id => view.rows.some(row => row.item.id === id && !row.hiddenStats)))
        throw new Error("Выберите только участников CLASH с доступными ХП.")
      await submitEdits(
        ids.map(id => ({ id, field: "damage", value })),
        view,
      )
      setAmount("")
      setMessage("Применён урон " + value + ". Целей: " + ids.length + ".")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось применить урон.")
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <section className="damage-panel" aria-label="Нанесение урона">
      <div className="damage-actions">
        <label>
          Урон
          <input
            inputMode="numeric"
            placeholder="0"
            value={amount}
            disabled={busy}
            onChange={event => {
              setAmount(event.target.value)
              setMessage("")
              setError("")
            }}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.repeat) {
                event.preventDefault()
                void apply(marked.length === 0)
              }
            }}
          />
        </label>
        <button
          type="button"
          disabled={busy || !amount.trim() || !marked.length}
          onClick={() => void apply(false)}
        >
          По отметкам ({marked.length})
        </button>
        <button
          type="button"
          disabled={busy || !amount.trim()}
          onClick={() => void apply(true)}
        >
          По выделению на карте
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {message && <small role="status">{message}</small>}
    </section>
  )
}
