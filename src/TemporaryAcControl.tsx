import { useEffect, useRef, useState } from "react"
import type { TemporaryAc } from "./types"

export function TemporaryAcControl({
  name,
  effect,
  disabled,
  onChange,
}: {
  name: string
  effect?: TemporaryAc | null
  disabled?: boolean
  onChange: (effect: TemporaryAc | null) => Promise<void>
}) {
  const [value, setValue] = useState(effect ? String(effect.value) : "")
  const [rounds, setRounds] = useState(effect ? String(effect.remaining) : "1")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const dirty = useRef(false)
  const effectValue = effect?.value
  const effectRemaining = effect?.remaining
  useEffect(() => {
    if (dirty.current) return
    setValue(effectValue === undefined ? "" : String(effectValue))
    setRounds(effectRemaining === undefined ? "1" : String(effectRemaining))
  }, [effectValue, effectRemaining])

  const save = async (next: TemporaryAc | null) => {
    setError("")
    setBusy(true)
    try {
      await onChange(next)
      dirty.current = false
      setValue(next ? String(next.value) : "")
      setRounds(next ? String(next.remaining) : "1")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить КЗ.")
    } finally {
      setBusy(false)
    }
  }
  const apply = () => {
    const armor = Number(value)
    const duration = Number(rounds)
    if (
      !value.trim() ||
      !Number.isInteger(armor) ||
      armor < 0 ||
      armor > 40 ||
      !rounds.trim() ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > 1_000_000
    ) {
      setError("Укажите КЗ от 0 до 40 и целое число раундов от 1 до 1 000 000.")
      return
    }
    void save({ value: armor, duration, remaining: duration })
  }
  return (
    <section
      className="temporary-ac"
      aria-label={`Временное КЗ ${name}`}
      onKeyDown={event => {
        if (
          event.key === "Enter" &&
          !event.nativeEvent.isComposing &&
          event.target instanceof HTMLInputElement &&
          !disabled &&
          !busy
        ) {
          event.preventDefault()
          apply()
        }
      }}
    >
      <strong>Временное КЗ</strong>
      <div className="temporary-ac-fields">
        <label>
          Значение КЗ
          <input
            aria-label={`Временное КЗ ${name}`}
            type="number"
            min="0"
            max="40"
            step="1"
            value={value}
            disabled={disabled || busy}
            onChange={event => {
              dirty.current = true
              setValue(event.target.value)
              setError("")
            }}
          />
        </label>
        <label>
          Раундов
          <input
            aria-label={`Раунды временного КЗ ${name}`}
            type="number"
            min="1"
            max="1000000"
            step="1"
            value={rounds}
            disabled={disabled || busy}
            onChange={event => {
              dirty.current = true
              setRounds(event.target.value)
              setError("")
            }}
          />
        </label>
      </div>
      <p>Отсчёт начинается при переходе к следующему раунду.</p>
      <div className="temporary-ac-actions">
        <button type="button" disabled={disabled || busy} onClick={apply}>
          Применить временное КЗ
        </button>
        {effect && (
          <button
            type="button"
            className="quiet"
            disabled={disabled || busy}
            onClick={() => void save(null)}
          >
            Снять эффект
          </button>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
