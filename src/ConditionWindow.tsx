import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { ConditionHistory } from "./ConditionHistory"
import { CONDITIONS, conditionDefinition, conditionTimingLabel } from "./conditions"
import { CONDITION_WINDOW_ID } from "./conditionWindowApi"
import { canEdit, orderedCombatants } from "./model"
import { store } from "./store"
import { readTokenProfile } from "./tokenData"
import type {
  ConditionEffect,
  ConditionEvent,
  ConditionId,
  ConditionPatch,
  ConditionTiming,
  TokenProfile,
} from "./types"

const query = new URLSearchParams(location.search)
const initialToken = query.get("token")
const initialCombatant = query.get("combatant")

const iconPaths: Record<ConditionId, string> = {
  blinded:
    "M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Zm7 0a3 3 0 1 0 6 0 3 3 0 0 0-6 0ZM4 4l16 16",
  charmed: "M12 20S4 15 4 10a4 4 0 0 1 8-1.6A4 4 0 0 1 20 10c0 5-8 10-8 10Z",
  deafened: "M7 11V9a5 5 0 1 1 10 0c0 3-3.5 3.2-3.5 6a2.5 2.5 0 0 1-5 0M3 3l18 18",
  exhaustion: "M5 7h13v10H5zM18 10h3v4h-3M8 10v4",
  frightened:
    "M5 20V9a7 7 0 0 1 14 0v11l-3-2-2 2-2-2-2 2-2-2-3 2ZM9 10h.01M15 10h.01M10 15q2-2 4 0",
  grappled:
    "m9 15 6-6M7 18l-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m7-5 1-1a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0",
  incapacitated: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM8 8l8 8m0-8-8 8",
  invisible:
    "M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Zm7 0a3 3 0 1 0 6 0 3 3 0 0 0-6 0Z",
  paralyzed: "m13 2-8 11h6l-1 9 9-12h-6l1-8ZM3 4l18 17",
  petrified: "M12 2 20 7v10l-8 5-8-5V7ZM14 4l-4 6 3 2-3 7",
  poisoned:
    "M12 2S5.5 9 5.5 14a6.5 6.5 0 0 0 13 0C18.5 9 12 2 12 2ZM9 13h.01M15 13h.01M9 17q3-2 6 0",
  prone: "M6 11a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm3 3h5l4 4m-8-4-2 4m6-4 4-2M3 20h18",
  restrained: "M5 6c4 0 3 12 7 12s3-12 7-12M5 18c4 0 3-12 7-12s3 12 7 12",
  stunned:
    "m12 2 1.5 5L18 5l-2 4.5 5 1.5-5 1.5 2 4.5-4.5-2L12 21l-1.5-6L6 17l2-4.5L3 11l5-1.5L6 5l4.5 2Z",
  unconscious: "M4 15h7l-6 6h7M13 5h7l-6 6h7",
  cursed: "M12 2 14 7l5-2-2 5 5 2-5 2 2 5-5-2-2 5-2-5-5 2 2-5-5-2 5-2-2-5 5 2Z",
}

function Icon({ id }: { id: ConditionId }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={iconPaths[id]} />
    </svg>
  )
}

type Target = {
  key: string
  profile: TokenProfile
  target: { id: string } | { tokenId: string }
  editable: boolean
  combatantId?: string
  tokenId?: string
}

export function ConditionWindow() {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [chosen, setChosen] = useState<string | null>(null)
  useEffect(() => store.start(), [])
  const targets: Target[] = orderedCombatants(snapshot)
    .filter(c => {
      const item = c.tokenId && snapshot.items.find(i => i.id === c.tokenId)
      return !(
        snapshot.actor?.role !== "GM" &&
        ((item && !item.visible) ||
          (c.faction === "npc" && snapshot.settings.hideNpcStats))
      )
    })
    .map(c => ({
      key: `combatant:${c.id}`,
      profile: c,
      target: { id: c.id },
      editable: canEdit(c, snapshot.actor, snapshot.settings),
      combatantId: c.id,
      tokenId: c.tokenId,
    }))

  const item =
    initialToken &&
    snapshot.items.find(
      i =>
        i.id === initialToken &&
        i.type === "IMAGE" &&
        ["CHARACTER", "MOUNT"].includes(i.layer) &&
        (snapshot.actor?.role === "GM" || i.visible),
    )
  if (item && !targets.some(t => t.tokenId === item.id)) {
    const profile =
      snapshot.tokenProfiles[item.id] ??
      readTokenProfile(item, snapshot.actor?.role === "GM" ? "npc" : "pc")
    const hidden =
      snapshot.actor?.role !== "GM" &&
      profile.faction === "npc" &&
      snapshot.settings.hideNpcStats
    if (!hidden)
      targets.unshift({
        key: `token:${item.id}`,
        profile,
        target: { tokenId: item.id },
        tokenId: item.id,
        editable:
          !!snapshot.actor &&
          (snapshot.actor.role === "GM" ||
            snapshot.settings.playerEdit === "all" ||
            item.createdUserId === snapshot.actor.id),
      })
  }
  const target =
    chosen !== null
      ? targets.find(t => t.key === chosen)
      : initialToken
        ? targets.find(t => t.tokenId === initialToken)
        : initialCombatant
          ? targets.find(t => t.combatantId === initialCombatant)
          : targets[0]
  const events = (snapshot.conditionEvents ?? []).filter(
    e =>
      target &&
      ((!!target.combatantId && e.combatantId === target.combatantId) ||
        (!!e.tokenId && e.tokenId === target.tokenId)),
  )

  return (
    <main className="condition-window">
      <header className="condition-window-header">
        <div>
          <small>RECOMBAT · УПРАВЛЕНИЕ</small>
          <h1>Состояния</h1>
          <p>Добавляйте и снимайте состояния вручную. Правила D&amp;D 2014.</p>
        </div>
        <button
          className="condition-close"
          type="button"
          aria-label="Закрыть окно состояний"
          onClick={() => void OBR.modal.close(CONDITION_WINDOW_ID)}
        >
          ×
        </button>
      </header>
      {!OBR.isAvailable ? (
        <p className="condition-window-message">
          Откройте состояния через REcombat в Owlbear Rodeo.
        </p>
      ) : !snapshot.ready || snapshot.loading ? (
        <p className="condition-window-message" role="status">
          Загружаем участников…
        </p>
      ) : !target ? (
        <div className="condition-window-message" role="status">
          {initialToken || initialCombatant
            ? "Участник или токен недоступен в текущей сцене."
            : "Добавьте участника в REcombat, чтобы назначить состояние."}
        </div>
      ) : (
        <ConditionEditor
          key={`${snapshot.sceneKey}:${target.key}`}
          target={target}
          targets={targets}
          events={events}
          onChoose={setChosen}
        />
      )}
      <footer className="condition-window-footer">
        Длительность обновляется при переключении ходов и раундов.
      </footer>
    </main>
  )
}

function ConditionEditor({
  target,
  targets,
  events,
  onChoose,
}: {
  target: Target
  targets: Target[]
  events: ConditionEvent[]
  onChoose: (key: string) => void
}) {
  const [condition, setCondition] = useState<ConditionId>("blinded")
  const [search, setSearch] = useState("")
  const [source, setSource] = useState("")
  const [duration, setDuration] = useState("")
  const [timed, setTimed] = useState(false)
  const [timing, setTiming] = useState<ConditionTiming>("round")
  const [level, setLevel] = useState(1)
  const [editing, setEditing] = useState<ConditionEffect | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const editor = useRef<HTMLDivElement>(null)
  const effects = target.profile.conditions ?? []
  const selected = conditionDefinition(condition)
  const selectEffect = (effect: ConditionEffect) => {
    setCondition(effect.condition)
    setEditing({ ...effect })
    setSource(effect.source)
    setTimed(effect.remaining !== null)
    setDuration(effect.remaining === null ? "" : String(effect.remaining))
    setTiming(effect.timing)
    setLevel(effect.level ?? 1)
    setError("")
  }
  const reset = (id: ConditionId = condition) => {
    setCondition(id)
    setEditing(null)
    setSource("")
    setTimed(false)
    setDuration("")
    setTiming("round")
    setLevel(1)
    setError("")
  }
  const chooseCondition = (id: ConditionId) => {
    const effect = effects.find(e => e.condition === id)
    if (effect) selectEffect(effect)
    else reset(id)
    if (window.matchMedia("(max-width: 720px)").matches)
      editor.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
        block: "start",
      })
  }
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
    const rounds = timed ? Number(duration) : null
    if (
      rounds !== null &&
      (!duration.trim() || !Number.isInteger(rounds) || rounds < 1 || rounds > 999)
    ) {
      setError("Укажите срок от 1 до 999 раундов.")
      return
    }
    void run(async () => {
      if (editing) {
        const patch: ConditionPatch = {}
        if (source.trim() !== editing.source) patch.source = source.trim()
        if (rounds !== editing.remaining) patch.duration = rounds
        if (timing !== editing.timing) patch.timing = timing
        if (condition === "exhaustion" && level !== editing.level) patch.level = level
        await store.updateCondition(target.target, editing.id, patch)
      } else {
        await store.addCondition(target.target, {
          condition,
          source: source.trim(),
          duration: rounds,
          timing,
          ...(condition === "exhaustion" ? { level } : {}),
        })
      }
      reset()
    })
  }
  const remove = (effect: ConditionEffect) =>
    void run(async () => {
      await store.removeCondition(target.target, effect.id)
      if (editing?.id === effect.id) reset()
    })
  return (
    <div className="condition-window-body">
      <section className="condition-chooser" aria-label="Выбор состояния">
        <div className="condition-section-title">
          <strong>Выберите состояние</strong>
          <small>15 состояний · 1 эффект</small>
        </div>
        <input
          aria-label="Поиск по названию"
          type="search"
          placeholder="Поиск по названию"
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
        <div className="condition-grid">
          {CONDITIONS.filter(item =>
            item.name.toLowerCase().includes(search.trim().toLowerCase()),
          ).map(item => (
            <button
              type="button"
              key={item.id}
              className={condition === item.id ? "selected" : ""}
              aria-pressed={condition === item.id}
              onClick={() => chooseCondition(item.id)}
            >
              <Icon id={item.id} />
              <span>{item.name}</span>
              {effects.some(effect => effect.condition === item.id) && (
                <span aria-label="уже действует">✓</span>
              )}
            </button>
          ))}
        </div>
        {search &&
          !CONDITIONS.some(item =>
            item.name.toLowerCase().includes(search.trim().toLowerCase()),
          ) && <p>Ничего не найдено.</p>}
        <p className="condition-chooser-note">
          «Проклят» — отдельный эффект, а не состояние D&amp;D.
        </p>
        <details className="condition-token-legend">
          <summary>Обозначения на токенах</summary>
          <ul>
            {CONDITIONS.map(item => (
              <li key={item.id}>
                <b>{item.badge}</b> {item.name}
              </li>
            ))}
          </ul>
          <small>
            Число после обозначения — количество источников; у истощения — уровень.
          </small>
        </details>
      </section>
      <div className="condition-editor" ref={editor}>
        <label className="condition-field">
          Участник
          <select
            aria-label="Участник для состояний"
            value={target.key}
            onChange={event => onChoose(event.target.value)}
          >
            {targets.map(item => (
              <option key={item.key} value={item.key}>
                {item.profile.name}
              </option>
            ))}
          </select>
        </label>
        <section aria-label={`Состояния ${target.profile.name}`}>
          <div className="condition-selected">
            <span className="condition-selected-icon">
              <Icon id={condition} />
            </span>
            <div>
              <strong>{selected.name}</strong>
              <small>
                {selected.effect
                  ? "Дополнительный эффект"
                  : editing
                    ? "Уже действует · можно изменить срок"
                    : "Состояние D&D 2014"}
              </small>
            </div>
          </div>
          <p className="condition-rule">{selected.description}</p>
          <p className="condition-rule-note">
            Последствия в игре определяют ведущий и игрок.
          </p>
          {!target.editable && (
            <p role="status">У вас нет прав на изменение этого участника.</p>
          )}
          <form onSubmit={submit} className="condition-modal-form">
            {condition === "exhaustion" && (
              <label className="condition-field">
                Уровень истощения
                <select
                  aria-label={`Уровень истощения ${target.profile.name}`}
                  value={level}
                  disabled={!target.editable || busy}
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
            <fieldset disabled={!target.editable || busy}>
              <legend>Срок действия</legend>
              <label className="condition-radio">
                <input
                  type="radio"
                  name="duration"
                  checked={!timed}
                  onChange={() => setTimed(false)}
                />{" "}
                Пока не снимут вручную
              </label>
              <label className="condition-radio">
                <input
                  type="radio"
                  name="duration"
                  checked={timed}
                  onChange={() => setTimed(true)}
                />{" "}
                Указать срок
              </label>
              {timed && (
                <div className="condition-duration-row">
                  <label className="condition-field">
                    {editing ? "Осталось раундов" : "Раундов"}
                    <input
                      aria-label={`Раунды состояния ${target.profile.name}`}
                      type="number"
                      min="1"
                      max="999"
                      step="1"
                      value={duration}
                      onChange={event => setDuration(event.target.value)}
                    />
                  </label>
                  <label className="condition-field">
                    Уменьшать в момент
                    <select
                      aria-label={`Отсчёт состояния ${target.profile.name}`}
                      value={timing}
                      onChange={event => setTiming(event.target.value as ConditionTiming)}
                    >
                      <option value="round">Смена раунда</option>
                      <option value="start">Начало хода участника</option>
                      <option value="end">Конец хода участника</option>
                    </select>
                  </label>
                </div>
              )}
              {timed && (
                <small className="condition-duration-note">
                  Отсчёт начинается с ближайшего выбранного события. При нуле источник
                  снимается.
                </small>
              )}
              <label className="condition-field">
                Источник · необязательно
                <input
                  aria-label={`Источник состояния ${target.profile.name}`}
                  maxLength={80}
                  placeholder="Например, заклинание или ловушка"
                  value={source}
                  onChange={event => setSource(event.target.value)}
                />
              </label>
              <div className="condition-submit-row">
                <button type="submit" className="condition-submit">
                  {editing ? "Сохранить изменения" : "Добавить состояние"}
                </button>
                {editing && (
                  <button type="button" onClick={() => remove(editing)}>
                    Снять
                  </button>
                )}
              </div>
              {editing && condition !== "exhaustion" && (
                <button className="condition-extra" type="button" onClick={() => reset()}>
                  + Ещё один источник
                </button>
              )}
            </fieldset>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </form>
          <div className="condition-active">
            <div className="condition-section-title">
              <strong>Сейчас на участнике</strong>
              <small>{effects.length} состояний</small>
            </div>
            {effects.length ? (
              <ul>
                {effects.map(effect => (
                  <li key={effect.id}>
                    <span className="condition-active-icon">
                      <Icon id={effect.condition} />
                    </span>
                    <span className="condition-active-copy">
                      <strong>
                        {conditionDefinition(effect.condition).name}
                        {effect.level ? ` · уровень ${effect.level}` : ""}
                      </strong>
                      <small>
                        {effect.source ? `${effect.source} · ` : ""}
                        {effect.remaining === null
                          ? "До снятия"
                          : `${effect.remaining} р. · ${conditionTimingLabel(
                              effect.timing,
                            )}`}
                      </small>
                    </span>
                    <button
                      type="button"
                      disabled={!target.editable || busy}
                      aria-label={`Изменить ${
                        conditionDefinition(effect.condition).name
                      }${effect.source ? ` · ${effect.source}` : ""} у ${
                        target.profile.name
                      }`}
                      onClick={() => selectEffect(effect)}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      disabled={!target.editable || busy}
                      aria-label={`Снять ${conditionDefinition(effect.condition).name}${
                        effect.source ? ` · ${effect.source}` : ""
                      } у ${target.profile.name}`}
                      onClick={() => remove(effect)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Нет активных состояний.</p>
            )}
          </div>
          <ConditionHistory events={events} />
        </section>
      </div>
    </div>
  )
}
