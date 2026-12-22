import { CompactRoster, StatsVisibility } from "./CompactRoster"
import { SymbolIcon } from "./TokenVisuals"
import { HealthBar } from "./HealthBar"
import { RoomMode } from "./RoomMode"
import {
  canChangeHealth,
  canRollInitiative,
  isCriticalHp,
  isOwnCharacter,
  spectator,
  statsHidden,
} from "./visibility"
import { DamageForm } from "./DamageForm"
import { RosterSelection } from "./RosterSelection"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { store } from "./store"
import { canControl, canEdit, orderedCombatants } from "./model"
import { AudioControls } from "./AudioControls"
import { TemporaryAcControl } from "./TemporaryAcControl"
import { openConditionWindow } from "./conditionWindowApi"
import { openSheetWindow, openTokenDetails } from "./tokenWindowApi"
import { ConditionBadge } from "./ConditionBadge"
import "./conditions.css"
import { CONDITIONS } from "./conditions"
import TokenEditor from "./TokenEditor"
import { readTokenProfile } from "./tokenData"
import pkg from "../package.json"
import type { Combatant, Settings, Snapshot } from "./types"
import { SOURCE_URL } from "./types"
import { LssConnectionPanel } from "./LssConnectionPanel"
import { LssPauseNotice } from "./LssPauseNotice"
import { LssInventoryPicker } from "./LssInventoryPicker"
import { isLssParticipant, sheetId } from "./lssParticipants"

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
  const english = document.documentElement.lang === "en"
  const site = "https://toaldo27.github.io/REcombat/"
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
      <nav className="edition-links" aria-label="RU / EN">
        <a
          href={site}
          hrefLang="ru"
          lang="ru"
          aria-current={!english ? "page" : undefined}
        >
          Русский
        </a>
        <a
          href={site + "en/"}
          hrefLang="en"
          lang="en"
          aria-current={english ? "page" : undefined}
        >
          English
        </a>
      </nav>
      <section className="install">
        <h2>Добавить в Owlbear Rodeo</h2>
        <p>
          В комнате откройте Extras → Extensions. Нажмите «+» справа от поиска и вставьте
          ссылку в Install Link.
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
          Нажмите ADD и включите REcombat в My Extensions. Откройте сцену и нажмите на
          скрещённые мечи слева вверху.
        </small>
      </section>
      {location.origin === new URL(site).origin && (
        <a
          className="edition-download"
          href={site + "downloads/REcombat-" + (english ? "EN" : "RU") + ".zip"}
          download
        >
          Скачать готовую сборку для своего сервера (ZIP)
        </a>
      )}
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
  save: (value: string, startValue: string | number | null) => void
  disabled?: boolean
  text?: boolean
  placeholder?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const cancelled = useRef(false)
  const startValue = useRef(value)
  return (
    <input
      aria-label={label}
      value={draft ?? String(value ?? "")}
      disabled={disabled}
      placeholder={placeholder}
      inputMode={text ? "text" : "decimal"}
      onChange={event => {
        if (draft === null) startValue.current = value
        setDraft(event.target.value)
      }}
      onBlur={() => {
        if (!cancelled.current && draft !== null) save(draft.trim(), startValue.current)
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

function ConditionControls({
  c,
  perform,
}: {
  c: Combatant
  perform: (task: Promise<unknown>) => void
}) {
  return (
    <div className="condition-card-action">
      <button
        type="button"
        onClick={() => perform(openConditionWindow({ combatantId: c.id }))}
      >
        Состояния {c.conditions?.length ? `· ${c.conditions.length}` : ""}
      </button>
      {!!c.conditions?.length && (
        <div className="condition-card-icons" aria-label="Активные состояния">
          {CONDITIONS.filter(definition =>
            c.conditions!.some(item => item.condition === definition.id),
          ).map(definition => {
            const id = definition.id
            const effects = c.conditions!.filter(item => item.condition === id)
            const count = id === "exhaustion" ? effects[0].level ?? 1 : effects.length
            const detail =
              id === "exhaustion"
                ? `, уровень ${count}`
                : count > 1
                  ? `, источников: ${count}`
                  : ""
            return (
              <ConditionBadge
                key={id}
                id={id}
                label={definition.name + detail}
                count={count}
                effect={definition.effect}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}

function CombatantCard({
  c,
  snapshot,
  perform,
  editToken,
  marked,
  toggleMark,
  rolling,
  roll,
  sameName,
}: {
  c: Combatant
  rolling: boolean
  roll: () => void
  sameName: boolean
  marked: boolean
  toggleMark: () => void
  editToken: (id: string) => void
  snapshot: Snapshot
  perform: (task: Promise<unknown>) => void
}) {
  const lssManaged = !!c.lss?.sync && c.lss.provider === "character-api"
  const paused = !!c.lss?.paused
  const placed = !!c.tokenId && snapshot.items.some(item => item.id === c.tokenId)
  const unavailable = lssManaged ? c.lss?.unavailable ?? [] : []
  const hpUnavailable = unavailable.includes("hp")
  const tempHpUnavailable = unavailable.includes("tempHp")
  const baseAcUnavailable = unavailable.includes("ac")
  const acUnavailable = baseAcUnavailable && !c.temporaryAc
  const hidden = statsHidden(
    snapshot,
    c,
    snapshot.items.find(item => item.id === c.tokenId),
  )
  const editable = !hidden && canEdit(c, snapshot.actor, snapshot.settings)
  const active = snapshot.turn.active && snapshot.turn.combatantId === c.id
  const patch = (
    field: "name" | "bonus" | "initiative" | "hp" | "maxHp" | "tempHp" | "ac",
    value: string,
    startValue?: string | number | null,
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
    if (field === "hp" && lssManaged) {
      const desired = Number(value)
      const original = Number(startValue)
      if (
        !value ||
        !Number.isSafeInteger(desired) ||
        desired < 0 ||
        desired > 1_000_000 ||
        !Number.isSafeInteger(original)
      ) {
        perform(Promise.reject(new Error("Введите целое значение ХП от 0 до 1 000 000.")))
        return
      }
      const delta = desired - original
      if (delta) perform(store.dispatch({ kind: "hp", id: c.id, delta }))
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
      className={`combatant ${active ? "active" : ""} ${
        !hidden && !hpUnavailable && c.hp === 0 ? "down" : ""
      }`}
      data-testid={`combatant-${c.id}`}
    >
      <div className="combatant-top">
        {!snapshot.settings.gmMode && !hidden && editable && (
          <label className="target-toggle">
            <input
              className="damage-target"
              type="checkbox"
              checked={marked}
              aria-label={"Выбрать " + c.name}
              onChange={toggleMark}
            />
          </label>
        )}
        <div className="combatant-identity">
          <strong title={c.name}>{c.name}</strong>
          <span>
            {c.faction === "pc" ? "Персонаж" : "NPC"}
            {lssManaged && !hidden && (
              <>
                {" "}
                ·{" "}
                <button
                  type="button"
                  className="open-character-sheet"
                  aria-label={`Открыть лист LSS · ${c.name}`}
                  onClick={() => perform(openSheetWindow({ combatantId: c.id }))}
                >
                  Лист LSS ↗
                </button>
              </>
            )}
            {c.localLssId && " · Локальный"}
            {lssManaged && !hidden && sameName && " · " + sheetId(c)?.slice(-6)}
          </span>
        </div>
        {active && <span className="turn-label">ХОД</span>}
      </div>
      <LssPauseNotice
        row={c}
        onLocal={
          snapshot.actor?.role === "GM"
            ? id => perform(store.changeLssLink(c.id, id, "local"))
            : undefined
        }
      />
      {snapshot.actor?.role === "GM" && isLssParticipant(c) && !paused && (
        <LssInventoryPicker
          gmId={snapshot.actor.id}
          characterId={sheetId(c)!}
          name={c.name}
          placed={placed}
        />
      )}
      <div className="stats">
        <div className="initiative-stat">
          <span>Инициатива</span>
          <div className="input-action">
            <Field
              label={`Инициатива ${c.name}`}
              value={c.initiative}
              placeholder="—"
              save={value => patch("initiative", value)}
              disabled={!editable || rolling}
            />
            <button
              type="button"
              title={
                lssManaged
                  ? "Бросить инициативу в открытом листе LSS"
                  : "Бросить инициативу"
              }
              aria-label={`Бросить инициативу ${c.name}`}
              aria-busy={rolling}
              disabled={!editable || paused || rolling}
              onClick={roll}
            >
              {rolling ? "…" : "Бросить"}
            </button>
          </div>
        </div>
        {hidden ? (
          <div className="hidden-stats">
            Показатели скрыты
            {c.statsHidden && <HealthBar c={c} hidden />}
          </div>
        ) : (
          <>
            <div className="hp-stat">
              <span title="Текущие и максимальные ХП">ХП · тек. / макс.</span>
              <div className="hp-inputs">
                <Field
                  label={`ХП ${c.name}`}
                  value={hpUnavailable ? null : c.hp}
                  placeholder={hpUnavailable ? "—" : undefined}
                  save={(value, startValue) => patch("hp", value, startValue)}
                  disabled={!editable || hpUnavailable || paused}
                />
                <span>/</span>
                <Field
                  label={`Максимум ХП ${c.name}`}
                  value={hpUnavailable ? null : c.maxHp}
                  placeholder={hpUnavailable ? "—" : undefined}
                  save={value => patch("maxHp", value)}
                  disabled={!editable || lssManaged}
                />
              </div>
            </div>
            <label className={`ac-stat${c.temporaryAc ? " temporary" : ""}`}>
              <span title={c.temporaryAc ? "Временный класс защиты" : "Класс защиты"}>
                КЗ
              </span>
              <Field
                label={`КЗ ${c.name}`}
                value={acUnavailable ? null : c.temporaryAc?.value ?? c.ac}
                placeholder={acUnavailable ? "—" : undefined}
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
                disabled={!editable || (lssManaged && !c.temporaryAc)}
              />
            </label>
          </>
        )}
      </div>
      {!hidden && (
        <div className="health-display">
          {!hpUnavailable && (
            <div
              className={isCriticalHp(c.hp / c.maxHp) ? "hp-bar critical" : "hp-bar"}
              role="progressbar"
              aria-label={`Здоровье ${c.name}`}
              aria-valuemin={0}
              aria-valuemax={c.maxHp}
              aria-valuenow={c.hp}
            >
              <i style={{ width: `${Math.min(100, (c.hp / c.maxHp) * 100)}%` }} />
            </div>
          )}
          {!tempHpUnavailable && (c.tempHp ?? 0) > 0 && (
            <span>Временные ХП +{c.tempHp}</span>
          )}
          {lssManaged && unavailable.length > 0 && (
            <span role="status">
              LSS: недоступны{" "}
              {unavailable
                .map(field => ({ hp: "ХП", tempHp: "временные ХП", ac: "КЗ" })[field])
                .join(", ")}
              .
            </span>
          )}
          {lssManaged && !hpUnavailable && !paused && (
            <span>
              Разница с исходным значением отправляется как урон или лечение в LSS.
            </span>
          )}
          {c.temporaryAc && (
            <span className="temporary-ac-status">
              Временное КЗ {c.temporaryAc.value} · осталось раундов:{" "}
              {c.temporaryAc.remaining} · основное КЗ {baseAcUnavailable ? "—" : c.ac}
            </span>
          )}
        </div>
      )}
      {rolling && lssManaged && (
        <small className="roll-result" role="status">
          Ждём бросок из LSS…
        </small>
      )}
      {!rolling && lssManaged && c.initiativeSource === "lss" && (
        <small className="roll-result">Инициатива из LSS · {c.initiative}</small>
      )}
      {!rolling && c.lastRoll && (
        <small className="roll-result">
          d{c.lastRoll.sides} · {c.lastRoll.natural} {c.bonus >= 0 ? "+" : "−"}{" "}
          {Math.abs(c.bonus)}
        </small>
      )}
      {!hidden && <ConditionControls c={c} perform={perform} />}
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
              disabled={
                !editable ||
                (snapshot.actor?.role !== "GM" && snapshot.settings.hideNpcStats)
              }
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
          {(!lssManaged || !hidden) && (
            <label>
              Бонус инициативы{lssManaged && " · LSS"}
              <Field
                label={`Бонус ${c.name}`}
                value={lssManaged ? c.lss?.initiativeBonus ?? null : c.bonus}
                placeholder={lssManaged ? "Из листа" : undefined}
                save={value => patch("bonus", value)}
                disabled={!editable || lssManaged}
              />
            </label>
          )}
          {!hidden && (
            <label>
              Временные ХП
              <Field
                label={`Временные ХП ${c.name}`}
                value={tempHpUnavailable ? null : c.tempHp ?? 0}
                placeholder={tempHpUnavailable ? "—" : undefined}
                save={value => patch("tempHp", value)}
                disabled={!editable || tempHpUnavailable || paused}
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
                value={baseAcUnavailable ? null : c.ac}
                placeholder={baseAcUnavailable ? "—" : undefined}
                save={value => patch("ac", value)}
                disabled={!editable}
              />
            </label>
          )}
          {!snapshot.settings.gmMode && (
            <StatsVisibility c={c} snapshot={snapshot} perform={perform} />
          )}
          {placed && !hidden && (
            <div className="combatant-detail-actions">
              <button type="button" onClick={() => editToken(c.tokenId!)}>
                {snapshot.actor?.role === "GM" ? "Редактировать токен" : "Данные токена"}
              </button>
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
          {!s.gmMode && (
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
          )}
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
          )
            .filter(([key]) => !s.gmMode || key !== "playersCanAdvance")
            .filter(([key]) => gm || !["showHp", "showAc", "hideNpcStats"].includes(key))
            .map(([key, label]) => (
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
  const [rolling, setRolling] = useState<string[]>([])
  const [editingToken, setEditingToken] = useState<string>()
  const compact = !!snapshot.settings.gmMode
  const viewing = spectator(snapshot)
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setMarks([])
    setEditingToken(undefined)
    setPicker(false)
    if (scroll.current) scroll.current.scrollTop = 0
  }, [snapshot.sceneKey, compact, snapshot.actor?.id, snapshot.actor?.role])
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
  const gm = snapshot.actor?.role === "GM"
  const visibleTokens = snapshot.items.filter(
    item =>
      (item.layer === "CHARACTER" || item.layer === "MOUNT") &&
      item.type === "IMAGE" &&
      (gm || item.visible),
  )
  const tokens = visibleTokens.filter(
    item =>
      gm ||
      !statsHidden(
        snapshot,
        snapshot.combatants.find(row => row.tokenId === item.id) ??
          snapshot.tokenProfiles[item.id] ??
          readTokenProfile(item, "pc"),
        item,
      ),
  )
  const invisibleIds = new Set(
    snapshot.actor?.role === "GM"
      ? []
      : snapshot.items.filter(item => !item.visible).map(item => item.id),
  )
  const roster = orderedCombatants(snapshot).filter(
    c => !c.tokenId || !invisibleIds.has(c.tokenId),
  )
  const selectable = roster.filter(
    c => canEdit(c, snapshot.actor, snapshot.settings) && !statsHidden(snapshot, c),
  )
  const healthSelectable = compact
    ? roster.filter(c => canChangeHealth(snapshot, c))
    : selectable
  const selected = healthSelectable.filter(c => marks.includes(c.id))
  const sheetNames = new Map<string, number>()
  for (const c of roster) {
    if (sheetId(c) && !statsHidden(snapshot, c))
      sheetNames.set(c.name, (sheetNames.get(c.name) ?? 0) + 1)
  }
  const rollable = roster.filter(c => canRollInitiative(snapshot, c) && !c.lss?.paused)
  const rollInitiative = async (rows: Combatant[]) => {
    const targets = rows.filter(c => !rolling.includes(c.id))
    if (!targets.length) return
    setRolling(old => [...old, ...targets.map(c => c.id)])
    const results = await Promise.allSettled(
      targets.map(async c => {
        try {
          await store.roll(c.id)
        } finally {
          setRolling(old => old.filter(id => id !== c.id))
        }
      }),
    )
    const failures = results.flatMap((result, index) =>
      result.status === "rejected" ? [{ row: targets[index], cause: result.reason }] : [],
    )
    if (failures.length) {
      const { row, cause } = failures[0]
      const reason =
        cause instanceof Error ? cause.message : "Не удалось бросить инициативу."
      const more = failures.length > 1 ? ` и ещё ${failures.length - 1}` : ""
      throw new Error(`${row.name}${more} — ${reason}`)
    }
  }
  const marked = selected.map(c => c.id)
  useEffect(() => {
    // Drop stale marks when a participant leaves or permissions change.
    if (marks.length !== marked.length) setMarks(marked)
  }, [marked, marks.length])
  const editingItem = gm && tokens.find(item => item.id === editingToken)
  const configureToken = (id: string) => {
    if (gm) setEditingToken(id)
    else perform(openTokenDetails(snapshot, id))
  }
  const current = roster.find(c => c.id === snapshot.turn.combatantId)
  let turnTitle = snapshot.turn.active
    ? current?.name ?? "Выберите следующего участника"
    : "Бой"
  if (compact && current && snapshot.turn.active) {
    const item = tokens.find(t => t.id === current.tokenId)
    turnTitle =
      viewing && isOwnCharacter(snapshot, current, item)
        ? "Ваш ход"
        : `Ходит ${current.name}`
  }
  const control = canControl(snapshot.actor, snapshot.settings)
  const available = snapshot.ready && !snapshot.loading
  const toggleMark = (id: string) =>
    setMarks(old => (old.includes(id) ? old.filter(mark => mark !== id) : [...old, id]))
  const renderCard = (c: Combatant) => (
    <CombatantCard
      key={c.id}
      c={c}
      snapshot={snapshot}
      perform={perform}
      rolling={rolling.includes(c.id)}
      sameName={(sheetNames.get(c.name) ?? 0) > 1}
      roll={() => perform(rollInitiative([c]))}
      marked={marked.includes(c.id)}
      toggleMark={() => toggleMark(c.id)}
      editToken={configureToken}
    />
  )
  const selection = healthSelectable.length > 0 && (
    <RosterSelection
      total={healthSelectable.length}
      ids={marked}
      selectAll={checked => setMarks(checked ? healthSelectable.map(c => c.id) : [])}
      remove={
        gm
          ? () => perform(store.dispatch({ kind: "removeMany", ids: marked }))
          : undefined
      }
    />
  )
  const rollAll = (
    <button
      className="quiet"
      disabled={!rollable.length || rolling.length > 0}
      aria-label={gm ? "Бросить инициативу всем" : "Бросить инициативу своим"}
      title={gm ? "Бросить инициативу всем" : "Бросить инициативу своим"}
      onClick={() => perform(rollInitiative(rollable))}
    >
      {compact ? (
        <>
          <SymbolIcon name="dice" /> <span>{gm ? "Бросить всем" : "Бросить своим"}</span>
        </>
      ) : (
        "Бросить инициативу всем"
      )}
    </button>
  )
  const damage = roster.length > 0 && (
    <DamageForm
      markedCount={marked.length}
      blocked={selected.some(c => c.lss?.paused || c.lss?.unavailable?.includes("hp"))}
      allowHealing={compact}
      onApply={async (amount, fromMap, healing) => {
        const ids = fromMap
          ? ((await OBR.player.getSelection()) ?? []).map(tokenId => {
              const c = roster.find(row => row.tokenId === tokenId)
              if (!c) throw new Error("Выделите только токены участников боя.")
              return c.id
            })
          : marked
        if (!ids.length)
          throw new Error(
            fromMap ? "Выделите токены на карте Owlbear." : "Отметьте цели в списке.",
          )
        if (healing) {
          const targets = ids.map(id => roster.find(c => c.id === id))
          if (
            targets.some(
              c =>
                !c ||
                !canChangeHealth(snapshot, c) ||
                c.lss?.paused ||
                c.lss?.unavailable?.includes("hp"),
            )
          )
            throw new Error("Проверьте доступность ХП выбранных участников.")
          const results = await Promise.allSettled(
            ids.map(id => store.dispatch({ kind: "hp", id, delta: amount })),
          )
          const count = results.filter(result => result.status === "fulfilled").length
          if (count !== ids.length)
            throw new Error(`Лечение применено к ${count} из ${ids.length} участников.`)
        } else await store.dispatch({ kind: "damage", ids, amount })
        return ids.length
      }}
    />
  )
  const audio = (
    <AudioControls
      roomSound={snapshot.settings.sound}
      canControlRoom={snapshot.actor?.role === "GM" && snapshot.ready}
      onRoomSoundChange={enabled =>
        perform(store.dispatch({ kind: "settings", patch: { sound: enabled } }))
      }
      showRoundOption
    />
  )
  const utilities = (
    <>
      {(!compact || !roster.length) && (
        <section className="condition-control" aria-label="Управление состояниями">
          <button type="button" onClick={() => perform(openConditionWindow())}>
            Состояния участников ↗
          </button>
        </section>
      )}
      <LssConnectionPanel snapshot={snapshot} />
    </>
  )
  return (
    <main className={compact ? "tracker compact" : "tracker"}>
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
        {available && <RoomMode snapshot={snapshot} />}
      </header>
      {available && (
        <section className={`turn-panel ${snapshot.turn.active ? "running" : ""}`}>
          <div className="turn-summary">
            {snapshot.turn.active && (
              <p className="eyebrow">Раунд {snapshot.turn.round}</p>
            )}
            <h1 title={snapshot.turn.active ? turnTitle : undefined}>{turnTitle}</h1>
          </div>
          {viewing ? (
            <div className="viewing">
              <SymbolIcon name="lock" />
              Ходами управляет мастер
            </div>
          ) : (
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
                    <span className="back-long">Предыдущий</span>
                    <span className="back-short">Назад</span>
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
          )}
        </section>
      )}
      <div className="tracker-content" ref={scroll}>
        {!compact && audio}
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
            {!compact && utilities}
            {compact && roster.length ? (
              <CompactRoster
                key={JSON.stringify([
                  snapshot.sceneKey,
                  snapshot.actor?.id,
                  snapshot.actor?.role,
                ])}
                snapshot={snapshot}
                roster={roster}
                marked={marked}
                toggleMark={toggleMark}
                renderCard={renderCard}
                renderConditions={c => <ConditionControls c={c} perform={perform} />}
                selection={selection}
                groupDamage={damage}
                rollAll={gm || rollable.length ? rollAll : null}
                rollOne={c => perform(rollInitiative([c]))}
                rolling={rolling}
                perform={perform}
              />
            ) : (
              <section className="roster">
                <div className="section-title">
                  <h2>
                    Участники <span>{roster.length}</span>
                  </h2>
                  {!viewing && rollAll}
                </div>
                {selection}
                {roster.length ? (
                  <div className="roster-list">{roster.map(renderCard)}</div>
                ) : (
                  <div className="roster-empty">
                    <strong>Пока никого</strong>
                    <p>
                      {viewing
                        ? "Мастер ещё не добавил участников."
                        : "Выделите токены на карте или добавьте участника по имени."}
                    </p>
                  </div>
                )}
              </section>
            )}
            {compact && audio}
            {compact && viewing && <LssConnectionPanel snapshot={snapshot} />}
            {!viewing && (
              <>
                {compact && utilities}
                {!compact && damage}
                {compact && !marked.length && damage && (
                  <details className="settings">
                    <summary>Урон по выделению на карте</summary>
                    {damage}
                  </details>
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
                            const selected = visibleTokens.find(
                              item => ids?.includes(item.id),
                            )
                            if (!selected)
                              throw new Error("Выделите токен персонажа на карте.")
                            return openTokenDetails(snapshot, selected.id)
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
                              disabled={snapshot.combatants.some(
                                c => c.tokenId === item.id,
                              )}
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
                              aria-label={
                                (gm ? "Настроить токен " : "Данные токена ") + item.name
                              }
                              onClick={() => configureToken(item.id)}
                            >
                              {gm ? "Настроить" : "Посмотреть"}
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
                      readTokenProfile(editingItem)
                    }
                    combatant={snapshot.combatants.find(
                      c => c.tokenId === editingItem.id,
                    )}
                    removed={snapshot.removedTokenIds.includes(editingItem.id)}
                    settings={snapshot.settings}
                    defaultFaction="npc"
                    gm
                    onSave={(patch, options) =>
                      store.saveTokenProfile(editingItem.id, patch, options)
                    }
                    onAdd={initiative => store.addTokens([editingItem], { initiative })}
                    onClose={() => setEditingToken(undefined)}
                  />
                )}
                <SettingsPanel snapshot={snapshot} perform={perform} />
              </>
            )}
          </>
        )}
        <Source />
      </div>
    </main>
  )
}

export default function App() {
  return OBR.isAvailable ? <Combat /> : <Landing />
}
