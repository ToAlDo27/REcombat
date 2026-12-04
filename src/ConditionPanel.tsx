import { useState, type FormEvent } from "react"
import { CONDITIONS, conditionDefinition, conditionTimingLabel } from "./conditions"
import type {
  ConditionEffect,
  ConditionEvent,
  ConditionId,
  ConditionPatch,
  ConditionTiming,
} from "./types"
import "./conditions.css"

type NewEffect = Omit<ConditionEffect, "id" | "remaining">

export function ConditionPanel({
  name,
  effects,
  disabled,
  onAdd,
  onUpdate,
  onRemove,
}: {
  name: string
  effects?: ConditionEffect[]
  disabled?: boolean
  onAdd: (effect: NewEffect) => Promise<void>
  onUpdate: (id: string, patch: ConditionPatch) => Promise<void>
  onRemove: (id: string) => Promise<void>
}) {
  const [condition, setCondition] = useState<ConditionId>("blinded")
  const [source, setSource] = useState("")
  const [duration, setDuration] = useState("")
  const [timing, setTiming] = useState<ConditionTiming>("round")
  const [level, setLevel] = useState(1)
  const [editing, setEditing] = useState<ConditionEffect | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const visible = effects ?? []

  const run = async (task: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await task()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить состояние.")
    } finally {
      setBusy(false)
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const rounds = duration.trim() ? Number(duration) : null
    if (rounds !== null && (!Number.isInteger(rounds) || rounds < 1 || rounds > 999)) {
      setError("Укажите срок от 1 до 999 раундов или оставьте поле пустым.")
      return
    }
    void run(async () => {
      if (editing) {
        const patch: ConditionPatch = {}
        if (source.trim() !== editing.source) patch.source = source.trim()
        if (rounds !== editing.remaining) patch.duration = rounds
        if (timing !== editing.timing) patch.timing = timing
        if (condition === "exhaustion" && level !== editing.level) patch.level = level
        await onUpdate(editing.id, patch)
        setEditing(null)
        setDuration("")
      } else {
        await onAdd({
          condition,
          source: source.trim(),
          duration: rounds,
          timing,
          ...(condition === "exhaustion" ? { level } : {}),
        })
      }
      setSource("")
    })
  }
  return (
    <section className="condition-panel" aria-label={`Состояния ${name}`}>
      <div className="condition-heading">
        <strong>Сейчас на участнике</strong>
        <small>{visible.length}</small>
      </div>
      {visible.length ? (
        <ul className="condition-list">
          {visible.map(effect => (
            <li key={effect.id}>
              <span className="condition-chip" aria-hidden="true">
                {conditionDefinition(effect.condition).badge}
              </span>
              <span className="condition-copy">
                <strong>
                  {conditionDefinition(effect.condition).name}
                  {effect.level ? ` · уровень ${effect.level}` : ""}
                </strong>
                <small>
                  {effect.source ? `${effect.source} · ` : ""}
                  {effect.remaining === null
                    ? "До снятия"
                    : `${effect.remaining} р. · ${conditionTimingLabel(effect.timing)}`}
                </small>
              </span>
              <button
                type="button"
                className="quiet"
                disabled={disabled || busy}
                aria-label={`Изменить ${conditionDefinition(effect.condition).name}${
                  effect.source ? ` · ${effect.source}` : ""
                } у ${name}`}
                onClick={() => {
                  setEditing({ ...effect })
                  setCondition(effect.condition)
                  setSource(effect.source)
                  setDuration(effect.remaining === null ? "" : String(effect.remaining))
                  setTiming(effect.timing)
                  setLevel(effect.level ?? 1)
                  setError("")
                }}
              >
                Изменить
              </button>
              <button
                type="button"
                className="quiet"
                disabled={disabled || busy}
                aria-label={`Снять ${conditionDefinition(effect.condition).name}${
                  effect.source ? ` · ${effect.source}` : ""
                } у ${name}`}
                onClick={() =>
                  void run(async () => {
                    await onRemove(effect.id)
                    if (editing?.id === effect.id) {
                      setEditing(null)
                      setSource("")
                      setDuration("")
                    }
                  })
                }
              >
                Снять
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="condition-empty">Нет активных состояний.</p>
      )}
      <form className="condition-form" onSubmit={submit}>
        <label>
          Состояние или эффект
          <select
            aria-label={`Состояние ${name}`}
            value={condition}
            disabled={disabled || busy || !!editing}
            onChange={event => setCondition(event.target.value as ConditionId)}
          >
            <optgroup label="Состояния D&D 2014">
              {CONDITIONS.filter(item => !item.effect).map(item => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Другие эффекты">
              {CONDITIONS.filter(item => item.effect).map(item => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <p className="condition-description">
          {conditionDefinition(condition).description}
        </p>
        {condition === "exhaustion" && (
          <label>
            Уровень истощения
            <select
              aria-label={`Уровень истощения ${name}`}
              value={level}
              disabled={disabled || busy}
              onChange={event => setLevel(Number(event.target.value))}
            >
              {[1, 2, 3, 4, 5, 6].map(value => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="condition-form-row">
          <label>
            {editing ? "Осталось раундов" : "Раундов"} <small>необязательно</small>
            <input
              aria-label={`Раунды состояния ${name}`}
              type="number"
              min="1"
              max="999"
              step="1"
              placeholder="До снятия"
              value={duration}
              disabled={disabled || busy}
              onChange={event => setDuration(event.target.value)}
            />
          </label>
          <label>
            Уменьшать в момент
            <select
              aria-label={`Отсчёт состояния ${name}`}
              value={timing}
              disabled={disabled || busy || !duration.trim()}
              onChange={event => setTiming(event.target.value as ConditionTiming)}
            >
              <option value="round">Смена раунда</option>
              <option value="start">Начало хода участника</option>
              <option value="end">Конец хода участника</option>
            </select>
          </label>
        </div>
        <label>
          Источник <small>необязательно</small>
          <input
            aria-label={`Источник состояния ${name}`}
            maxLength={80}
            placeholder="Например, заклинание"
            value={source}
            disabled={disabled || busy}
            onChange={event => setSource(event.target.value)}
          />
        </label>
        <div className="condition-form-actions">
          <button type="submit" disabled={disabled || busy}>
            {editing
              ? "Сохранить изменения"
              : condition === "exhaustion" &&
                  visible.some(item => item.condition === "exhaustion")
                ? "Изменить уровень"
                : "Добавить состояние"}
          </button>
          {editing && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setEditing(null)
                setSource("")
                setDuration("")
                setError("")
              }}
            >
              Отмена
            </button>
          )}
        </div>
        <small>
          Управление ручное: правила и последствия применяют игроки и ведущий.
        </small>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>
      <details className="condition-legend">
        <summary>Обозначения на токенах</summary>
        <ul>
          {CONDITIONS.map(item => (
            <li key={item.id}>
              <span className="condition-chip" aria-hidden="true">
                {item.badge}
              </span>
              {item.name}
            </li>
          ))}
        </ul>
        <small>
          Число после обозначения — количество источников; у истощения — уровень.
        </small>
      </details>
    </section>
  )
}

export function ConditionHistory({ events }: { events: ConditionEvent[] }) {
  const action = {
    added: "добавлено",
    updated: "изменено",
    removed: "снято",
    expired: "срок истёк",
    restored: "восстановлено",
  }
  return (
    <details className="condition-history">
      <summary>Журнал состояний и раундов</summary>
      {events.length ? (
        <ol>
          {events
            .slice(-30)
            .reverse()
            .map(event => (
              <li key={event.id}>
                <strong>Раунд {event.round}</strong> · {event.name}:{" "}
                {conditionDefinition(event.condition).name} — {action[event.action]}
                {event.source ? ` (${event.source})` : ""}
              </li>
            ))}
        </ol>
      ) : (
        <p>Пока нет событий состояний.</p>
      )}
    </details>
  )
}
