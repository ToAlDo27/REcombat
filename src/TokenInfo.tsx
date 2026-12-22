import { useEffect, useState } from "react"
import { conditionDefinition, zeroHp } from "./conditions"
import { ConditionIcon } from "./ConditionIcon"
import { HealthBar, stats } from "./HealthBar"
import { LssSheetFrame } from "./LssSheetWindow"
import { Armor, Portrait, SymbolIcon } from "./TokenVisuals"
import type { TokenView } from "./tokenView"

function Vitals({ view }: { view: TokenView }) {
  const { profile, hidden, prepared } = view
  if (!prepared) return <p className="token-empty">Показатели пока не заполнены</p>
  const { hp, temp } = stats(profile)
  if (hidden)
    return (
      <div className="token-vitals">
        <span className="token-locked">
          <SymbolIcon name="lock" />
          ХП и КЗ скрыты мастером
        </span>
        <HealthBar c={profile} hidden />
        {zeroHp(profile) && <p>Без сознания</p>}
        {view.estimate && (
          <div className="token-estimates">
            {view.estimate.hp !== undefined && (
              <span>Оценка ХП: ≈ {view.estimate.hp}</span>
            )}
            {view.estimate.ac !== undefined && (
              <span>Оценка КЗ: ≈ {view.estimate.ac}</span>
            )}
          </div>
        )}
      </div>
    )
  return (
    <div className="token-vitals">
      <div className="token-figures">
        <div className="token-hp">
          <span>ХП</span>
          <strong>{hp === null ? "—" : hp}</strong>
          {hp !== null && <span>/ {profile.maxHp}</span>}
          {!!temp && <b title="Временные ХП">+{temp}</b>}
        </div>
        <div className="token-ac">
          {profile.temporaryAc ? (
            <span className="token-boost">
              Врем. КЗ · {profile.temporaryAc.remaining} р.
            </span>
          ) : (
            <span>КЗ</span>
          )}
          <Armor c={profile} />
        </div>
      </div>
      {hp !== null && <HealthBar c={profile} hidden={false} />}
    </div>
  )
}

export function TokenInfo({
  view,
  close,
  edit,
  conditions,
  busy,
}: {
  view: TokenView
  close: () => void
  edit: () => void
  conditions: () => void
  busy: boolean
}) {
  const { item, profile, prepared, own, active, gm, link, embed } = view
  // A rebind must never silently open a different person's sheet.
  const id = link?.characterId
  const [initialId, setInitialId] = useState(id)
  useEffect(() => {
    if (id && !initialId) setInitialId(id)
  }, [id, initialId])
  const changed = id && initialId && id !== initialId
  const sheet = !changed && link && embed
  return (
    <article
      className={sheet ? "token-info with-sheet" : "token-info"}
      aria-label="Данные токена"
    >
      <div className="token-overview">
        <header className="token-identity">
          <Portrait item={item} />
          <div className="token-person">
            <h1>{profile.name}</h1>
            <div className="token-byline">
              {own
                ? "Ваш персонаж"
                : !prepared
                  ? "Токен"
                  : profile.faction === "npc"
                    ? "Противник"
                    : "Персонаж"}
              {prepared && profile.initiative !== null && (
                <span>
                  Инициатива <b>{profile.initiative}</b>
                </span>
              )}
              {active && <em>Сейчас ходит</em>}
            </div>
          </div>
          <button
            type="button"
            className="quiet token-dismiss"
            aria-label="Закрыть окно токена"
            onClick={close}
          >
            ×
          </button>
        </header>
        <Vitals view={view} />
        {!!profile.conditions?.length && (
          <ul className="token-effects" aria-label="Состояния">
            {profile.conditions.map(effect => (
              <li key={effect.id}>
                <ConditionIcon id={effect.condition} />
                {conditionDefinition(effect.condition).name}
                {effect.level !== undefined && <b>{effect.level}</b>}
                {effect.remaining !== null && <span>{effect.remaining} р.</span>}
              </li>
            ))}
          </ul>
        )}
        {(gm || view.combatant) && (
          <div className="token-gm-actions">
            {gm && (
              <button type="button" onClick={edit} disabled={busy}>
                <SymbolIcon name="edit" />
                Редактировать
              </button>
            )}
            <button type="button" className="quiet" onClick={conditions} disabled={busy}>
              Состояния
            </button>
          </div>
        )}
        {changed ? (
          <p role="status">Привязка изменилась. Откройте карточку заново.</p>
        ) : (
          link && (
            <div className="token-sheet-link">
              <span>Long Story Short{link.paused && " · Синхронизация на паузе"}</span>
              <a href={link.url} rel="noopener noreferrer" target="_blank">
                Открыть в LSS ↗
              </a>
            </div>
          )
        )}
      </div>
      {sheet && <LssSheetFrame name={profile.name} link={link} />}
    </article>
  )
}
