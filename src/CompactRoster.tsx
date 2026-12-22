import { useEffect, useRef, useState, type ReactNode } from "react"
import { Armor, Portrait, SymbolIcon } from "./TokenVisuals"
import { HealthBar, stats } from "./HealthBar"
import { store } from "./store"
import {
  canChangeHealth,
  canRollInitiative,
  hiddenForOthers,
  isOwnCharacter,
  statsHidden,
} from "./visibility"
import { openSheetWindow, openTokenDetails, openTokenWindow } from "./tokenWindowApi"
import { isLssParticipant, sheetId } from "./lssParticipants"
import OBR from "@owlbear-rodeo/sdk"
import { requestOwnBinding } from "./lssOwnBinding"
import { zeroHp } from "./conditions"
import type { Combatant, CombatEstimate, EstimateField, Snapshot } from "./types"

function EstimateInput({
  field,
  value,
  update,
}: {
  field: EstimateField
  value?: number
  update: (value: number | null) => void
}) {
  const [draft, setDraft] = useState(value?.toString() ?? "")
  const editing = useRef(false)
  const dirty = useRef(false)
  useEffect(() => {
    if (!editing.current) setDraft(value?.toString() ?? "")
  }, [value])
  return (
    <label>
      {field === "hp" ? "Оценка ХП" : "Оценка КЗ"}
      <input
        inputMode="numeric"
        placeholder="–"
        value={draft}
        maxLength={7}
        onFocus={() => {
          editing.current = true
          dirty.current = false
        }}
        onChange={event => {
          const text = event.currentTarget.value
          if (/^\d*$/.test(text)) {
            dirty.current = true
            setDraft(text)
          }
        }}
        onBlur={() => {
          editing.current = false
          if (dirty.current) update(draft === "" ? null : Number(draft))
          setDraft(value?.toString() ?? "")
          dirty.current = false
        }}
        onKeyDown={event => {
          if (event.key === "Enter") event.currentTarget.blur()
        }}
      />
    </label>
  )
}

function SharedEstimates({
  value,
  update,
}: {
  value: CombatEstimate
  update: (field: EstimateField, next: number | null) => void
}) {
  return (
    <>
      <div className="personal-fields">
        {(["hp", "ac"] as const).map(field => (
          <EstimateInput
            key={field}
            field={field}
            value={value[field]}
            update={next => update(field, next)}
          />
        ))}
      </div>
      <div className="private-notice">
        <SymbolIcon name="lock" /> Общая оценка игроков. Не реальные показатели.
        <button
          type="button"
          className="quiet"
          onClick={() => {
            update("hp", null)
            update("ac", null)
          }}
        >
          Сбросить
        </button>
      </div>
    </>
  )
}

type Perform = (task: Promise<unknown>) => void

export function StatsVisibility({
  c,
  snapshot,
  perform,
  iconOnly = false,
}: {
  c: Combatant
  snapshot: Snapshot
  perform: Perform
  iconOnly?: boolean
}) {
  if (snapshot.actor?.role !== "GM") return null
  const hidden = hiddenForOthers(c, snapshot.settings)
  const toggle = () =>
    perform(
      store.dispatch({
        kind: "patch",
        id: c.id,
        patch: { statsHidden: !hidden },
      }),
    )
  const icon = <SymbolIcon name={hidden ? "hidden" : "eye"} />
  if (iconOnly) {
    const label = hidden ? `Показать ХП и КЗ · ${c.name}` : `Скрыть ХП и КЗ · ${c.name}`
    return (
      <button
        type="button"
        className="row-visibility"
        data-hidden={hidden}
        aria-label={label}
        title={label}
        onClick={toggle}
      >
        {icon}
      </button>
    )
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={hidden}
      className="hide-switch"
      onClick={toggle}
    >
      {icon} Скрыть ХП и КЗ от игроков
      <i />
    </button>
  )
}

function QuickHealth({ c, perform }: { c: Combatant; perform: Perform }) {
  const [amount, setAmount] = useState("")
  const [busy, setBusy] = useState(false)
  const value = Number(amount)
  const disabled =
    busy || !value || value > 1_000_000 || !!c.lss?.paused || stats(c).hp === null
  const apply = (direction: 1 | -1) => {
    if (disabled) return
    setBusy(true)
    perform(
      store
        .dispatch({ kind: "hp", id: c.id, delta: direction * value })
        .then(() => setAmount(""))
        .finally(() => setBusy(false)),
    )
  }
  return (
    <div className="quick-health" aria-busy={busy}>
      <label>
        Количество ХП
        <input
          inputMode="numeric"
          maxLength={7}
          placeholder="0"
          value={amount}
          disabled={busy || c.lss?.paused || stats(c).hp === null}
          onChange={event => {
            if (/^\d*$/.test(event.currentTarget.value))
              setAmount(event.currentTarget.value)
          }}
        />
      </label>
      <button
        type="button"
        className="strike"
        disabled={disabled}
        onClick={() => apply(-1)}
      >
        <SymbolIcon name="damage" />
        Урон
      </button>
      <button
        type="button"
        className="restore"
        disabled={disabled}
        onClick={() => apply(1)}
      >
        <SymbolIcon name="heal" />
        Лечение
      </button>
    </div>
  )
}

export function CompactRoster({
  snapshot,
  roster,
  renderCard,
  renderConditions,
  perform,
  marked,
  toggleMark,
  selection,
  groupDamage,
  rollAll,
  rollOne,
  rolling,
}: {
  snapshot: Snapshot
  roster: Combatant[]
  renderCard: (c: Combatant) => ReactNode
  renderConditions: (c: Combatant) => ReactNode
  perform: Perform
  marked: string[]
  toggleMark: (id: string) => void
  groupDamage: ReactNode
  selection: ReactNode
  rollAll: ReactNode
  rollOne: (c: Combatant) => void
  rolling: string[]
}) {
  const gm = snapshot.actor?.role === "GM"
  const [picked, setPicked] = useState<string>()
  const [editing, setEditing] = useState<string>()

  const items = new Map(snapshot.items.map(item => [item.id, item]))
  const token = (c: Combatant) => (c.tokenId ? items.get(c.tokenId) : undefined)
  const active = snapshot.turn.active ? snapshot.turn.combatantId : null
  const list = useRef<HTMLDivElement>(null)
  // Follow turns inside the list without moving the card or the panel controls.
  useEffect(() => {
    const root = list.current
    const current = root?.querySelector('[aria-current="step"]')
    if (!root || !current) return
    const bounds = root.getBoundingClientRect()
    const row = current.getBoundingClientRect()
    if (row.top < bounds.top) root.scrollTop += row.top - bounds.top - 1
    if (row.bottom > bounds.bottom) root.scrollTop += row.bottom - bounds.bottom + 1
  }, [active])
  const chosen =
    roster.find(c => c.id === picked) ?? roster.find(c => c.id === active) ?? roster[0]
  const hidden = statsHidden(snapshot, chosen, token(chosen))
  const { hp, ac, temp } = stats(chosen)
  const initiatives = roster.flatMap(c => (c.initiative === null ? [] : [c.initiative]))
  const highest = Math.max(...initiatives)
  const lowest = Math.min(...initiatives)
  const initiativeTier = (value: number | null) => {
    if (value === null) return "unrolled"
    if (highest === lowest) return "middle"
    const fraction = (value - lowest) / (highest - lowest)
    return fraction >= 2 / 3 ? "high" : fraction <= 1 / 3 ? "low" : "middle"
  }
  const reverse = snapshot.settings.reverse
  const orderLabel = reverse ? "от меньшей к большей" : "от большей к меньшей"
  const sortLabel = "Инициатива: " + orderLabel
  const sortContent = (
    <>
      Иниц.
      <span className="initiative-arrow" aria-hidden="true">
        {reverse ? "↑" : "↓"}
      </span>
    </>
  )
  return (
    <div
      className={
        gm
          ? marked.length
            ? "compact-roster marking"
            : "compact-roster"
          : marked.length
            ? "compact-roster player marking"
            : "compact-roster player"
      }
    >
      <div className={rollAll ? "compact-head has-roll" : "compact-head"}>
        {gm ? (
          <button
            type="button"
            className="initiative-sort"
            title={sortLabel + " — изменить порядок"}
            aria-label={sortLabel}
            onClick={() =>
              perform(store.dispatch({ kind: "settings", patch: { reverse: !reverse } }))
            }
          >
            {sortContent}
          </button>
        ) : (
          <span className="initiative-sort" title={sortLabel} aria-label={sortLabel}>
            {sortContent}
          </span>
        )}
        <h2 aria-label={"Участники " + roster.length}>
          <span className="roster-title-full">Участники</span>
          <span className="roster-title-short" aria-hidden="true">
            Состав
          </span>
          <small>{roster.length}</small>
        </h2>
        {rollAll}
        <span>ХП</span>
        <span>КЗ</span>
      </div>
      {selection}
      <span className="visually-hidden" role="status">
        {sortLabel}
      </span>
      <div ref={list} className="compact-rows" aria-label="Порядок ходов">
        {roster.map(c => {
          const highlighted = marked.length ? marked.includes(c.id) : chosen.id === c.id
          const item = token(c)
          const hidden = statsHidden(snapshot, c, item)
          const mine = !gm && isOwnCharacter(snapshot, c, item)
          const { hp, temp } = stats(c)
          const estimate = !gm && hidden ? snapshot.estimates?.[c.id] : undefined
          return (
            <div className={`compact-row${highlighted ? " picked" : ""}`} key={c.id}>
              {canChangeHealth(snapshot, c) && (
                <input
                  type="checkbox"
                  className="compact-check"
                  checked={marked.includes(c.id)}
                  aria-label={"Выбрать " + c.name}
                  onChange={() => toggleMark(c.id)}
                />
              )}
              <button
                type="button"
                className="row-info"
                aria-current={c.id === active ? "step" : undefined}
                aria-pressed={highlighted}
                onClick={() => {
                  if (marked.length) return toggleMark(c.id)
                  setPicked(c.id)
                  setEditing(undefined)
                }}
              >
                <span
                  className="row-initiative"
                  data-tier={initiativeTier(c.initiative)}
                  title={
                    c.initiative === null
                      ? "Инициатива не брошена"
                      : "Инициатива: " + c.initiative
                  }
                >
                  {c.initiative ?? "—"}
                </span>
                <Portrait item={item} />
                <span className="row-name">
                  <b title={c.name}>{c.name}</b>
                  {zeroHp(c) ? (
                    <small className="row-unconscious">Без сознания</small>
                  ) : (
                    (c.id === active || mine || c.lss?.paused) && (
                      <small>
                        {c.id === active
                          ? mine
                            ? "Ваш ход"
                            : "Сейчас ходит"
                          : mine
                            ? "Ваш персонаж"
                            : "LSS · пауза"}
                      </small>
                    )
                  )}
                </span>
                <span className="row-health">
                  {!hidden && hp !== null && (
                    <span>
                      {hp}/{c.maxHp}
                      {!!temp && <em> +{temp}</em>}
                    </span>
                  )}
                  <HealthBar c={c} hidden={hidden} estimate={estimate?.hp} />
                </span>
                {hidden ? (
                  estimate?.ac !== undefined ? (
                    <Armor c={c} estimate={estimate.ac} />
                  ) : (
                    <span className="concealed" aria-label="ХП и КЗ скрыты мастером">
                      <SymbolIcon name="lock" />
                    </span>
                  )
                ) : (
                  <Armor c={c} />
                )}
              </button>
              <StatsVisibility c={c} snapshot={snapshot} perform={perform} iconOnly />
            </div>
          )
        })}
      </div>
      {marked.length ? (
        groupDamage
      ) : gm && editing === chosen.id ? (
        <div className="compact-edit">
          <button type="button" className="quiet" onClick={() => setEditing(undefined)}>
            ← К карточке
          </button>
          {renderCard(chosen)}
        </div>
      ) : (
        <article className="focus-card" key={chosen.id}>
          <div className="focus-title">
            <Portrait item={token(chosen)} />
            <div>
              <h3 title={chosen.name}>{chosen.name}</h3>
              <span>
                {chosen.faction === "npc" ? "Противник" : "Персонаж"} · Инициатива{" "}
                {chosen.initiative ?? "—"}
              </span>
            </div>
            {gm && (
              <button
                type="button"
                className="edit-choice"
                title="Редактировать участника"
                aria-label={`Редактировать ${chosen.name}`}
                onClick={() => {
                  setPicked(chosen.id)
                  setEditing(chosen.id)
                }}
              >
                <SymbolIcon name="edit" />
              </button>
            )}
          </div>
          {canRollInitiative(snapshot, chosen) && (
            <button
              className="quiet initiative-roll"
              type="button"
              disabled={!!chosen.lss?.paused || rolling.includes(chosen.id)}
              aria-label={"Бросить инициативу " + chosen.name}
              onClick={() => rollOne(chosen)}
            >
              <SymbolIcon name="dice" />{" "}
              {rolling.includes(chosen.id) ? "Бросаем…" : "Бросить инициативу"}
            </button>
          )}
          {hidden ? (
            <div className="conceal-notice">
              <SymbolIcon name="lock" />
              ХП и КЗ скрыты мастером
            </div>
          ) : (
            <dl className="focus-stats">
              <div>
                <dt>ХП</dt>
                <dd>{hp ?? "—"}</dd>
              </div>
              <div>
                <dt>Макс. ХП</dt>
                <dd>{hp === null ? "—" : chosen.maxHp}</dd>
              </div>
              <div>
                <dt>Врем. ХП</dt>
                <dd>{temp ?? "—"}</dd>
              </div>
              <div className={chosen.temporaryAc ? "temporary" : ""}>
                <dt>{chosen.temporaryAc ? "Врем. КЗ" : "КЗ"}</dt>
                <dd>{ac}</dd>
              </div>
            </dl>
          )}
          <HealthBar
            c={chosen}
            hidden={hidden}
            estimate={hidden ? snapshot.estimates?.[chosen.id]?.hp : undefined}
          />
          {hidden ? (
            <SharedEstimates
              value={snapshot.estimates?.[chosen.id] ?? {}}
              update={(field, value) =>
                perform(store.dispatch({ kind: "estimate", id: chosen.id, field, value }))
              }
            />
          ) : (
            <>
              {chosen.temporaryAc && (
                <p className="temporary-ac-status">
                  Осталось раундов {chosen.temporaryAc.remaining} · Основное КЗ{" "}
                  {chosen.lss?.unavailable?.includes("ac") ? "—" : chosen.ac}
                </p>
              )}
              {chosen.lss?.paused && <p>Синхронизация с LSS на паузе</p>}

              <StatsVisibility c={chosen} snapshot={snapshot} perform={perform} />
            </>
          )}
          {gm && (
            <label className="owner-select">
              Владелец персонажа
              <select
                aria-label="Владелец персонажа"
                value={chosen.assignedOwnerId ?? ""}
                onChange={event =>
                  perform(
                    store.dispatch({
                      kind: "patch",
                      id: chosen.id,
                      patch: { assignedOwnerId: event.currentTarget.value || null },
                    }),
                  )
                }
              >
                <option value="">По умолчанию</option>
                {snapshot.party
                  .filter(player => player.role === "PLAYER")
                  .filter(
                    (player, index, list) =>
                      list.findIndex(other => other.id === player.id) === index,
                  )
                  .map(player => (
                    <option key={player.id} value={player.id}>
                      {player.name}
                    </option>
                  ))}
                {chosen.assignedOwnerId &&
                  !snapshot.party.some(
                    player => player.id === chosen.assignedOwnerId,
                  ) && <option value={chosen.assignedOwnerId}>Игрок не в сети</option>}
              </select>
            </label>
          )}
          {!gm &&
            isLssParticipant(chosen) &&
            chosen.assignedOwnerId === snapshot.actor?.id &&
            !token(chosen) && (
              <button
                type="button"
                className="quiet"
                onClick={() =>
                  perform(
                    (async () => {
                      const ids = await OBR.player.getSelection()
                      if (ids?.length !== 1)
                        throw new Error("Выберите один свой токен на карте.")
                      await requestOwnBinding(snapshot, chosen.id, ids[0])
                    })(),
                  )
                }
              >
                Привязать лист к выбранному токену
              </button>
            )}
          {canChangeHealth(snapshot, chosen) && (
            <QuickHealth c={chosen} perform={perform} />
          )}
          {gm && isLssParticipant(chosen) && !token(chosen) && (
            <button
              type="button"
              className="quiet"
              onClick={() =>
                perform(
                  (async () => {
                    const ids = await OBR.player.getSelection()
                    if (ids?.length !== 1)
                      throw new Error("Выберите один токен на карте.")
                    await store.bindLssToken(ids[0], {
                      characterId: sheetId(chosen)!,
                      name: chosen.name,
                    })
                  })(),
                )
              }
            >
              Привязать лист к выбранному токену
            </button>
          )}
          {chosen.tokenId &&
            token(chosen) &&
            (gm || isOwnCharacter(snapshot, chosen, token(chosen))) && (
              <button
                type="button"
                className="quiet"
                onClick={() => perform(openTokenWindow(chosen.tokenId!, "lss"))}
              >
                Привязка LSS
              </button>
            )}
          {zeroHp(chosen) && <p className="unconscious-notice">Без сознания</p>}
          <div className="compact-extras">
            {canChangeHealth(snapshot, chosen) && renderConditions(chosen)}
            {chosen.tokenId && token(chosen) ? (
              <button
                type="button"
                className="quiet"
                onClick={() => perform(openTokenDetails(snapshot, chosen.tokenId!))}
              >
                Данные токена
              </button>
            ) : (
              !hidden &&
              sheetId(chosen) && (
                <button
                  type="button"
                  className="quiet"
                  onClick={() => perform(openSheetWindow({ combatantId: chosen.id }))}
                >
                  Лист LSS ↗
                </button>
              )
            )}
          </div>
        </article>
      )}
    </div>
  )
}
