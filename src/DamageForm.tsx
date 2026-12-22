import { useRef, useState } from "react"
import { parseDamage } from "./combatInput"

export function DamageForm({
  markedCount,
  blocked = false,
  allowHealing = false,
  onApply,
}: {
  markedCount: number
  blocked?: boolean
  allowHealing?: boolean
  onApply: (value: number, fromMap: boolean, healing?: boolean) => Promise<number>
}) {
  const [amount, setAmount] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const sending = useRef(false)
  async function apply(fromMap: boolean, healing = false) {
    if (sending.current || (!fromMap && blocked)) return
    sending.current = true
    setBusy(true)
    setError("")
    setMessage("")
    try {
      const value = parseDamage(amount)
      const count = await onApply(value, fromMap, healing)
      if (healing) {
        setAmount("")
        setMessage("Лечение применено: " + value + ". Целей: " + count + ".")
        return
      }
      setAmount("")
      setMessage("Применён урон " + value + ". Целей: " + count + ".")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось применить урон.")
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <section className="damage-panel" aria-label="Нанесение урона">
      <h2>{allowHealing ? "Урон и лечение" : "Нанести урон"}</h2>
      <p>
        {blocked
          ? "Для урона снимите отметки с участников на паузе или с недоступными ХП."
          : "Отметьте цели в списке или выделите токены на карте."}
      </p>
      <div className="damage-actions">
        <label>
          Значение урона
          <input
            aria-label="Урон"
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
                void apply(markedCount === 0)
              }
            }}
          />
        </label>
        <button
          type="button"
          disabled={busy || blocked || !amount.trim() || !markedCount}
          onClick={() => void apply(false)}
        >
          По отметкам ({markedCount})
        </button>
        <button
          type="button"
          disabled={busy || !amount.trim()}
          onClick={() => void apply(true)}
        >
          По выделению на карте
        </button>
        {allowHealing && (
          <button
            type="button"
            disabled={busy || blocked || !amount.trim() || !markedCount}
            onClick={() => void apply(false, true)}
          >
            Лечить выбранных ({markedCount})
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {message && <small role="status">{message}</small>}
    </section>
  )
}
