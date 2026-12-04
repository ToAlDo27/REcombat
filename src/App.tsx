import { DamageForm } from "./DamageForm"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { store } from "./store"
import { canControl, canEdit, orderedCombatants } from "./model"
import { AudioControls } from "./AudioControls"
import { TemporaryAcControl } from "./TemporaryAcControl"
import { ConditionHistory, ConditionPanel } from "./ConditionPanel"
import { conditionDefinition } from "./conditions"
import TokenEditor from "./TokenEditor"
import { readTokenProfile } from "./tokenData"
import pkg from "../package.json"
import type { Combatant, Settings, Snapshot } from "./types"
import { SOURCE_URL } from "./types"

const manifestUrl = new URL("manifest.json", document.baseURI).href

function Source() {
  return (
    <footer>
      <span>by ToAlDo27 · REcombat {pkg.version}</span>
      <a href={SOURCE_URL} target="_blank" rel="noreferrer">
        Исходный код ↗
      </a>
    </footer>
  )
}

function Landing() {
  const [copied, setCopied] = useState(false)
  return (
    <main className="landing">
      <header className="brand">
        <img src="./icon.svg" alt="" />
        <div>
          <strong>REcombat</strong>
          <span>для Owlbear Rodeo</span>
        </div>
        <span className="tag">{pkg.version}</span>
      </header>
      <section className="install">
        <h2>Добавить в Owlbear Rodeo</h2>
        <p>
          Откройте комнату → Extras → Extensions → Add Extension. Вставьте эту ссылку:
        </p>
        <a className="manifest-link" href={manifestUrl}>
          {manifestUrl}
        </a>
        <button
          className="primary"
          onClick={() => {
            void navigator.clipboard
              .writeText(manifestUrl)
              .then(() => setCopied(true))
              .catch(() => setCopied(false))
          }}
        >
          {copied ? "Ссылка скопирована ✓" : "Скопировать ссылку установки"}
        </button>
        <small>
          Откройте сцену и нажмите на значок REcombat. Для звука каждый игрок включает его
          у себя.
        </small>
      </section>
      <Source />
    </main>
  )
}

function Field({
  label,
  value,
  save,
  disabled,
  text = false,
  placeholder,
}: {
  label: string
  value: string | number | null
  save: (value: string) => void
  disabled?: boolean
  text?: boolean
  placeholder?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const cancelled = useRef(false)
  return (
    <input
      aria-label={label}
      value={draft ?? String(value ?? "")}
      disabled={disabled}
      placeholder={placeholder}
      inputMode={text ? "text" : "decimal"}
      onChange={event => setDraft(event.target.value)}
      onBlur={() => {
        if (!cancelled.current && draft !== null) save(draft.trim())
        cancelled.current = false
        setDraft(null)
      }}
      onKeyDown={event => {
        if (event.key === "Enter") event.currentTarget.blur()
        if (event.key === "Escape") {
          cancelled.current = true
          setDraft(null)
          event.currentTarget.blur()
        }
      }}
    />
  )
}

function CombatantCard({
  c,
  snapshot,
  perform,
  editToken,
  marked,
  toggleMark,
}: {
  c: Combatant
  marked: boolean
  toggleMark: () => void
  editToken: (id: string) => void
  snapshot: Snapshot
  perform: (task: Promise<unknown>) => void
}) {
  const editable = canEdit(c, snapshot.actor, snapshot.settings)
  const hidden =
    snapshot.actor?.role !== "GM" && c.faction === "npc" && snapshot.settings.hideNpcStats
  const active = snapshot.turn.active && snapshot.turn.combatantId === c.id
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [showConditions, setShowConditions] = useState(false)
  const patch = (
    field: "name" | "bonus" | "initiative" | "hp" | "maxHp" | "tempHp" | "ac",
    value: string,
  ) => {
    if (field === "name") {
      if (value)
        perform(store.dispatch({ kind: "patch", id: c.id, patch: { name: value } }))
      return
    }
    if (field === "hp") value = value.replace(/^−/, "-")
    if (field === "hp" && /^[+-]\d+(\.\d+)?$/.test(value)) {
      perform(store.dispatch({ kind: "hp", id: c.id, delta: Number(value) }))
      return
    }
    const number = field === "initiative" && value === "" ? null : Number(value)
    if (
      (value === "" && field !== "initiative") ||
      (number !== null && !Number.isFinite(number))
    )
      return
    perform(store.dispatch({ kind: "patch", id: c.id, patch: { [field]: number } }))
  }
  return (
    <article
      className={`combatant ${active ? "active" : ""} ${c.hp === 0 ? "down" : ""}`}
      data-testid={`combatant-${c.id}`}
    >
      <div className="combatant-top">
        {!hidden && editable && (
          <label className="target-toggle">
            <input
              className="damage-target"
              type="checkbox"
              checked={marked}
              aria-label={"Отметить " + c.name + " для урона"}
              onChange={toggleMark}
            />
            <span className="visually-hidden">Цель для урона</span>
          </label>
        )}
        <div className="combatant-identity">
          <strong title={c.name}>{c.name}</strong>
          <span>{c.faction === "pc" ? "Персонаж" : "NPC"}</span>
        </div>
        {active && <span className="turn-label">ХОД</span>}
      </div>
      <div className="stats">
        <div className="initiative-stat">
          <span>Инициатива</span>
          <div className="input-action">
            <Field
              label={`Инициатива ${c.name}`}
              value={c.initiative}
              placeholder="—"
              save={value => patch("initiative", value)}
              disabled={!editable}
            />
            <button
              type="button"
              title="Бросить инициативу"
              aria-label={`Бросить инициативу ${c.name}`}
              disabled={!editable}
              onClick={() => perform(store.roll(c.id))}
            >
              Бросить
            </button>
          </div>
        </div>
        {hidden ? (
          <div className="hidden-stats">Показатели скрыты</div>
        ) : (
          <>
            <div className="hp-stat">
              <span>ХП · текущие / максимум</span>
              <div className="hp-inputs">
                <Field
                  label={`ХП ${c.name}`}
                  value={c.hp}
                  save={value => patch("hp", value)}
                  disabled={!editable}
                />
                <span>/</span>
                <Field
                  label={`Максимум ХП ${c.name}`}
                  value={c.maxHp}
                  save={value => patch("maxHp", value)}
                  disabled={!editable}
                />
              </div>
            </div>
            <label className={`ac-stat${c.temporaryAc ? " temporary" : ""}`}>
              <span title={c.temporaryAc ? "Временный класс защиты" : "Класс защиты"}>
                КЗ
              </span>
              <Field
                label={`КЗ ${c.name}`}
                value={c.temporaryAc?.value ?? c.ac}
                save={value => {
                  if (!c.temporaryAc) return patch("ac", value)
                  if (!value) return
                  perform(
                    store.dispatch({
                      kind: "temporaryAcValue",
                      id: c.id,
                      value: Number(value),
                    }),
                  )
                }}
                disabled={!editable}
              />
            </label>
          </>
        )}
      </div>
      {!hidden && (
        <div className="health-display">
          <div
            className="hp-bar"
            role="progressbar"
            aria-label={`Здоровье ${c.name}`}
            aria-valuemin={0}
            aria-valuemax={c.maxHp}
            aria-valuenow={c.hp}
          >
            <i style={{ width: `${Math.min(100, (c.hp / c.maxHp) * 100)}%` }} />
          </div>
          {(c.tempHp ?? 0) > 0 && <span>Временные ХП +{c.tempHp}</span>}
          {c.temporaryAc && (
            <span className="temporary-ac-status">
              Временное КЗ {c.temporaryAc.value} · осталось раундов:{" "}
              {c.temporaryAc.remaining} · основное КЗ {c.ac}
            </span>
          )}
        </div>
      )}
      {c.lastRoll && (
        <small className="roll-result">
          d{c.lastRoll.sides} · {c.lastRoll.natural} {c.bonus >= 0 ? "+" : "−"}{" "}
          {Math.abs(c.bonus)}
        </small>
      )}
      {!hidden && (
        <div className="condition-card-action">
          <button
            type="button"
            aria-expanded={showConditions}
            onClick={() => setShowConditions(!showConditions)}
          >
            Состояния {c.conditions?.length ? `· ${c.conditions.length}` : ""}
          </button>
          {!!c.conditions?.length && (
            <span className="condition-card-label">
              {[
                ...new Set(
                  c.conditions.map(item => conditionDefinition(item.condition).name),
                ),
              ].join(", ")}
            </span>
          )}
        </div>
      )}
      {!hidden && showConditions && (
        <ConditionPanel
          name={c.name}
          effects={c.conditions}
          disabled={!editable}
          onAdd={effect => store.addCondition({ id: c.id }, effect)}
          onUpdate={(id, value) => store.updateCondition({ id: c.id }, id, value)}
          onRemove={id => store.removeCondition({ id: c.id }, id)}
        />
      )}
      <details className="combatant-details">
        <summary aria-label={`Параметры ${c.name}`}>Параметры участника</summary>
        <div className="combatant-details-content">
          <label>
            Имя
            <Field
              text
              label={`Имя ${c.name}`}
              value={c.name}
              save={value => patch("name", value)}
              disabled={!editable}
            />
          </label>
          <label>
            Тип
            <select
              aria-label={`Тип ${c.name}`}
              value={c.faction}
              disabled={!editable}
              onChange={event =>
                perform(
                  store.dispatch({
                    kind: "patch",
                    id: c.id,
                    patch: { faction: event.target.value as "pc" | "npc" },
                  }),
                )
              }
            >
              <option value="pc">Персонаж</option>
              <option value="npc">NPC</option>
            </select>
          </label>
          <label>
            Бонус инициативы
            <Field
              label={`Бонус ${c.name}`}
              value={c.bonus}
              save={value => patch("bonus", value)}
              disabled={!editable}
            />
          </label>
          {!hidden && (
            <label>
              Временные ХП
              <Field
                label={`Временные ХП ${c.name}`}
                value={c.tempHp ?? 0}
                save={value => patch("tempHp", value)}
                disabled={!editable}
              />
            </label>
          )}
          {!hidden && (
            <TemporaryAcControl
              name={c.name}
              effect={c.temporaryAc}
              disabled={!editable}
              onChange={temporaryAc =>
                store.dispatch({
                  kind: "patch",
                  id: c.id,
                  patch: { temporaryAc },
                })
              }
            />
          )}
          {!hidden && c.temporaryAc && (
            <label>
              Основное КЗ
              <Field
                label={`Основное КЗ ${c.name}`}
                value={c.ac}
                save={value => patch("ac", value)}
                disabled={!editable}
              />
            </label>
          )}
          <div className="combatant-detail-actions">
            {c.tokenId && (
              <button
                type="button"
                aria-label="Данные токена"
                onClick={() => editToken(c.tokenId!)}
              >
                Карточка токена
              </button>
            )}
            <button
              type="button"
              disabled={!editable}
              aria-label={`Удалить ${c.name}`}
              onClick={() => setConfirmRemove(!confirmRemove)}
            >
              Убрать из боя
            </button>
          </div>
          {confirmRemove && (
            <div className="confirm">
              <span>Убрать из боя?</span>
              <button
                onClick={() => perform(store.dispatch({ kind: "remove", id: c.id }))}
              >
                Убрать
              </button>
              <button onClick={() => setConfirmRemove(false)}>Отмена</button>
            </div>
          )}
        </div>
      </details>
    </article>
  )
}

function SettingsPanel({
  snapshot,
  perform,
}: {
  snapshot: Snapshot
  perform: (task: Promise<unknown>) => void
}) {
  const gm = snapshot.actor?.role === "GM"
  const s = snapshot.settings
  const patch = (value: Partial<Settings>) =>
    perform(store.dispatch({ kind: "settings", patch: value }))
  return (
    <details className="settings">
      <summary>
        Настройки боя <span>{gm ? "Для всей комнаты" : "Управляет ведущий"}</span>
      </summary>
      <fieldset disabled={!gm}>
        <div className="settings-grid">
          <label>
            Кость инициативы
            <select
              value={s.diceSides}
              onChange={event => patch({ diceSides: Number(event.target.value) })}
            >
              {[4, 6, 8, 10, 12, 20, 100].map(d => (
                <option key={d} value={d}>
                  d{d}
                </option>
              ))}
            </select>
          </label>
          <label>
            Режим броска
            <select
              value={s.rollMode}
              onChange={event =>
                patch({ rollMode: event.target.value as Settings["rollMode"] })
              }
            >
              <option value="normal">Обычный</option>
              <option value="advantage">Преимущество</option>
              <option value="disadvantage">Помеха</option>
            </select>
          </label>
          <label>
            Порядок ходов
            <select
              value={String(s.reverse)}
              onChange={event => patch({ reverse: event.target.value === "true" })}
            >
              <option value="false">От большего к меньшему</option>
              <option value="true">От меньшего к большему</option>
            </select>
          </label>
          <label>
            При добавлении токена
            <select
              value={s.tokenInitiative}
              onChange={event =>
                patch({
                  tokenInitiative: event.target.value as Settings["tokenInitiative"],
                })
              }
            >
              <option value="manual">Взять инициативу из карточки</option>
              <option value="roll">Сразу бросить инициативу</option>
              <option value="empty">Оставить инициативу пустой</option>
            </select>
          </label>
          <label>
            Редактирование игроков
            <select
              value={s.playerEdit}
              onChange={event =>
                patch({ playerEdit: event.target.value as Settings["playerEdit"] })
              }
            >
              <option value="all">Общий список — всем</option>
              <option value="own">Только свои участники</option>
            </select>
          </label>
        </div>
        <div className="checks">
          {(
            [
              ["showHp", "ХП на токенах"],
              ["showAc", "КЗ на токенах"],
              ["highlight", "Подсветка текущего хода"],
              ["playersCanAdvance", "Игроки могут переключать ход"],
              ["hideNpcStats", "Скрывать показатели NPC у игроков"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={s[key]}
                onChange={event => patch({ [key]: event.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
    </details>
  )
}

function Combat() {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [name, setName] = useState("")
  const [picker, setPicker] = useState(false)
  const [error, setError] = useState("")
  const [marks, setMarks] = useState<string[]>([])
  const [showConditions, setShowConditions] = useState(false)
  const [conditionTarget, setConditionTarget] = useState("")
  useEffect(() => setMarks([]), [snapshot.sceneKey])
  const [editingToken, setEditingToken] = useState<string>()
  useEffect(() => store.start(), [])
  const perform = (task: Promise<unknown>) => {
    setError("")
    void task.catch(cause =>
      setError(
        cause instanceof Error
          ? cause.message
          : "Не удалось сохранить изменение. Повторите действие.",
      ),
    )
  }
  const tokens = snapshot.items.filter(
    item =>
      (item.layer === "CHARACTER" || item.layer === "MOUNT") &&
      item.type === "IMAGE" &&
      (snapshot.actor?.role === "GM" || item.visible),
  )
  const invisibleIds = new Set(
    snapshot.actor?.role === "GM"
      ? []
      : snapshot.items.filter(item => !item.visible).map(item => item.id),
  )
  const roster = orderedCombatants(snapshot).filter(
    c => !c.tokenId || !invisibleIds.has(c.tokenId),
  )
  const marked = roster
    .filter(
      c =>
        marks.includes(c.id) &&
        canEdit(c, snapshot.actor, snapshot.settings) &&
        !(
          snapshot.actor?.role !== "GM" &&
          c.faction === "npc" &&
          snapshot.settings.hideNpcStats
        ),
    )
    .map(c => c.id)
  const editingItem = tokens.find(item => item.id === editingToken)
  const current = roster.find(c => c.id === snapshot.turn.combatantId)
  const conditionRoster = roster.filter(
    c =>
      !(
        snapshot.actor?.role !== "GM" &&
        c.faction === "npc" &&
        snapshot.settings.hideNpcStats
      ),
  )
  const conditionCombatant =
    conditionRoster.find(c => c.id === conditionTarget) ?? conditionRoster[0]
  const conditionEvents = (snapshot.conditionEvents ?? []).filter(event =>
    conditionRoster.some(
      c => c.id === event.combatantId || (!!event.tokenId && c.tokenId === event.tokenId),
    ),
  )
  const control = canControl(snapshot.actor, snapshot.settings)
  const available = snapshot.ready && !snapshot.loading
  return (
    <main className="tracker">
      <header className="brand">
        <img src="./icon.svg" alt="" />
        <div>
          <strong>REcombat</strong>
          <span>Версия {pkg.version}</span>
        </div>
        <span
          className={`sync ${snapshot.pending ? "pending" : ""}`}
          title="Состояние хранится в текущей сцене"
        >
          {snapshot.loading
            ? "Загрузка…"
            : snapshot.pending
              ? "Сохраняем…"
              : snapshot.ready
                ? "● Сохранено"
                : "Нет сцены"}
        </span>
      </header>
      <AudioControls
        roomSound={snapshot.settings.sound}
        canControlRoom={snapshot.actor?.role === "GM" && snapshot.ready}
        onRoomSoundChange={enabled =>
          perform(store.dispatch({ kind: "settings", patch: { sound: enabled } }))
        }
        showRoundOption
      />
      {(error || snapshot.error) && (
        <div className="error" role="alert">
          {error || snapshot.error}
          <button
            onClick={() => {
              setError("")
              store.clearError()
            }}
            aria-label="Закрыть уведомление"
          >
            ×
          </button>
        </div>
      )}
      {!available ? (
        <section className="empty">
          <span>◇</span>
          <h2>{snapshot.loading ? "Загружаем бой…" : "Откройте сцену"}</h2>
          <p>Участники, настройки и текущий ход привязаны к сцене Owlbear Rodeo.</p>
        </section>
      ) : (
        <>
          <section className={`turn-panel ${snapshot.turn.active ? "running" : ""}`}>
            <div>
              {snapshot.turn.active && (
                <p className="eyebrow">Раунд {snapshot.turn.round}</p>
              )}
              <h1>
                {snapshot.turn.active
                  ? current?.name ?? "Выберите следующего участника"
                  : "Бой"}
              </h1>
            </div>
            <div className="turn-controls">
              {snapshot.turn.active ? (
                <>
                  <button
                    className="icon-button"
                    disabled={!control}
                    aria-label="Предыдущий ход"
                    title="Предыдущий ход"
                    onClick={() => perform(store.advance(-1))}
                  >
                    Предыдущий
                  </button>
                  <button
                    className="primary"
                    disabled={!control || !roster.length}
                    onClick={() => perform(store.advance(1))}
                  >
                    Следующий ход <span>→</span>
                  </button>
                  <button
                    className="quiet"
                    disabled={!control}
                    onClick={() => perform(store.endCombat())}
                  >
                    Завершить
                  </button>
                </>
              ) : (
                <button
                  className="primary"
                  disabled={!control || !roster.length}
                  onClick={() => perform(store.startCombat())}
                >
                  Начать бой <span>→</span>
                </button>
              )}
            </div>
          </section>

          <section className="condition-control" aria-label="Управление состояниями">
            <button
              type="button"
              aria-expanded={showConditions}
              onClick={() => setShowConditions(!showConditions)}
            >
              Состояния участников {showConditions ? "↑" : "↓"}
            </button>
            {showConditions &&
              (conditionCombatant ? (
                <>
                  <label className="condition-select">
                    Участник
                    <select
                      aria-label="Участник для состояний"
                      value={conditionCombatant.id}
                      onChange={event => setConditionTarget(event.target.value)}
                    >
                      {conditionRoster.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <ConditionPanel
                    key={conditionCombatant.id}
                    name={conditionCombatant.name}
                    effects={conditionCombatant.conditions}
                    disabled={
                      !canEdit(conditionCombatant, snapshot.actor, snapshot.settings)
                    }
                    onAdd={effect =>
                      store.addCondition({ id: conditionCombatant.id }, effect)
                    }
                    onUpdate={(id, value) =>
                      store.updateCondition({ id: conditionCombatant.id }, id, value)
                    }
                    onRemove={id =>
                      store.removeCondition({ id: conditionCombatant.id }, id)
                    }
                  />
                  <ConditionHistory events={conditionEvents} />
                </>
              ) : (
                <p>Добавьте участника, чтобы назначить состояние.</p>
              ))}
          </section>

          <section className="roster">
            <div className="section-title">
              <h2>
                Участники <span>{roster.length}</span>
              </h2>
              <button
                className="quiet"
                disabled={
                  !roster.some(c => canEdit(c, snapshot.actor, snapshot.settings))
                }
                onClick={() =>
                  perform(
                    Promise.all(
                      roster
                        .filter(c => canEdit(c, snapshot.actor, snapshot.settings))
                        .map(c => store.roll(c.id)),
                    ),
                  )
                }
              >
                Бросить инициативу всем
              </button>
            </div>
            {roster.length ? (
              <div className="roster-list">
                {roster.map(c => (
                  <CombatantCard
                    key={c.id}
                    c={c}
                    snapshot={snapshot}
                    perform={perform}
                    marked={marked.includes(c.id)}
                    toggleMark={() =>
                      setMarks(old =>
                        old.includes(c.id)
                          ? old.filter(id => id !== c.id)
                          : [...old, c.id],
                      )
                    }
                    editToken={setEditingToken}
                  />
                ))}
              </div>
            ) : (
              <div className="roster-empty">
                <strong>Пока никого</strong>
                <p>Выделите токены на карте или добавьте участника по имени.</p>
              </div>
            )}
          </section>
          {roster.length > 0 && (
            <DamageForm
              markedCount={marked.length}
              onApply={async (amount, fromMap) => {
                const ids = fromMap
                  ? ((await OBR.player.getSelection()) ?? []).map(tokenId => {
                      const c = roster.find(row => row.tokenId === tokenId)
                      if (!c) throw new Error("Выделите только токены участников боя.")
                      return c.id
                    })
                  : marked
                if (!ids.length)
                  throw new Error(
                    fromMap
                      ? "Выделите токены на карте Owlbear."
                      : "Отметьте цели в списке.",
                  )
                await store.dispatch({ kind: "damage", ids, amount })
                return ids.length
              }}
            />
          )}
          <section className="add-panel" aria-label="Добавление участников">
            <h2>Добавить участника</h2>
            <div className="add-buttons">
              <button
                onClick={() =>
                  perform(
                    OBR.player.getSelection().then(ids => {
                      const selected = tokens.filter(item => ids?.includes(item.id))
                      if (!selected.length)
                        throw new Error("Выделите токены персонажей на карте.")
                      return store.addTokens(selected)
                    }),
                  )
                }
              >
                ＋ Выделенные токены
              </button>
              <button
                className="quiet"
                onClick={() =>
                  perform(
                    OBR.player.getSelection().then(ids => {
                      const selected = tokens.find(item => ids?.includes(item.id))
                      if (!selected) throw new Error("Выделите токен персонажа на карте.")
                      setEditingToken(selected.id)
                    }),
                  )
                }
              >
                Данные токена
              </button>
              <button
                className="quiet"
                aria-expanded={picker}
                onClick={() => setPicker(!picker)}
              >
                Выбрать из сцены {picker ? "↑" : "↓"}
              </button>
            </div>
            {picker && (
              <div className="token-picker">
                {tokens.length ? (
                  tokens.map(item => (
                    <div key={item.id} className="token-picker-row">
                      <button
                        disabled={snapshot.combatants.some(c => c.tokenId === item.id)}
                        onClick={() => perform(store.addTokens([item]))}
                      >
                        <span>{item.name || "Без имени"}</span>
                        <span>
                          {snapshot.combatants.some(c => c.tokenId === item.id)
                            ? "✓"
                            : "＋"}
                        </span>
                      </button>
                      <button
                        className="quiet"
                        aria-label={"Настроить токен " + item.name}
                        onClick={() => setEditingToken(item.id)}
                      >
                        Настроить
                      </button>
                    </div>
                  ))
                ) : (
                  <p>В сцене нет токенов персонажей.</p>
                )}
              </div>
            )}
            <form
              className="add-manual"
              onSubmit={event => {
                event.preventDefault()
                if (name.trim()) {
                  perform(store.addManual(name.trim()))
                  setName("")
                }
              }}
            >
              <label className="manual-name">
                <span>Участник без токена</span>
                <input
                  aria-label="Имя участника"
                  placeholder="Имя участника без токена"
                  maxLength={200}
                  value={name}
                  onChange={event => setName(event.target.value)}
                />
              </label>
              <button type="submit" disabled={!name.trim()}>
                Добавить
              </button>
            </form>
          </section>
          {editingItem && (
            <TokenEditor
              key={snapshot.sceneKey + editingItem.id}
              item={editingItem}
              profile={
                snapshot.tokenProfiles[editingItem.id] ??
                readTokenProfile(
                  editingItem,
                  snapshot.actor?.role === "GM" ? "npc" : "pc",
                )
              }
              combatant={snapshot.combatants.find(c => c.tokenId === editingItem.id)}
              settings={snapshot.settings}
              defaultFaction={snapshot.actor?.role === "GM" ? "npc" : "pc"}
              disabled={
                snapshot.combatants.some(
                  c =>
                    c.tokenId === editingItem.id &&
                    !canEdit(c, snapshot.actor, snapshot.settings),
                ) ||
                (snapshot.settings.playerEdit === "own" &&
                  snapshot.actor?.role !== "GM" &&
                  !snapshot.combatants.some(c => c.tokenId === editingItem.id) &&
                  editingItem.createdUserId !== snapshot.actor?.id)
              }
              onSave={patch => store.saveTokenProfile(editingItem.id, patch)}
              onAdd={initiative => store.addTokens([editingItem], { initiative })}
              onClose={() => setEditingToken(undefined)}
            />
          )}
          <SettingsPanel snapshot={snapshot} perform={perform} />
        </>
      )}
      <Source />
    </main>
  )
}

export default function App() {
  return OBR.isAvailable ? <Combat /> : <Landing />
}
