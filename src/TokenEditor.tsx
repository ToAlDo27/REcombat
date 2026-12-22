import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import type { Item } from "@owlbear-rodeo/sdk"
import { readTokenProfile, tokenProfileFromCombatant } from "./tokenData"
import { normalizeLssLink } from "./lss"
import { TemporaryAcControl } from "./TemporaryAcControl"
import { useLssRoster } from "./useLssRoster"
import type {
  Combatant,
  Settings,
  TokenInitiative,
  TokenProfile,
  TokenProfilePatch,
} from "./types"

export interface TokenEditorProps {
  item: Item
  combatant?: Combatant
  profile?: TokenProfile
  settings: Settings
  defaultFaction?: "pc" | "npc"
  disabled?: boolean
  gm: boolean
  removed?: boolean
  inline?: boolean
  onSave: (patch: TokenProfilePatch, options?: { lssHpBase?: number }) => Promise<void>
  onAdd: (initiative?: TokenInitiative) => Promise<void>
  onClose: () => void
}

export default function TokenEditor({
  item,
  combatant,
  profile,
  settings,
  defaultFaction,
  disabled,
  gm,
  removed = false,
  inline = false,
  onSave,
  onAdd,
  onClose,
}: TokenEditorProps) {
  const lssHelpId = useId()
  const initial = combatant
    ? tokenProfileFromCombatant(combatant)
    : profile ?? readTokenProfile(item, defaultFaction)
  const [draft, setDraft] = useState(() => draftFromProfile(initial))
  const dirty = useRef(new Set<keyof typeof draft>())
  const hpStart = useRef<number | undefined>(undefined)
  const incoming = JSON.stringify(initial)
  const linkedLss = !!initial.lss?.sync && initial.lss.provider === "character-api"
  const syncStopped = linkedLss && (removed || !!initial.lss?.paused)
  const unavailable = linkedLss ? initial.lss?.unavailable ?? [] : []
  const canLinkLss = gm
  const roster = useLssRoster(canLinkLss)
  const selectedCharacter = normalizeLssLink(draft.lss)?.characterId.toLowerCase() ?? ""
  useEffect(() => {
    const latest = draftFromProfile(JSON.parse(incoming) as TokenProfile)
    setDraft(current => {
      const next = { ...current }
      for (const key of Object.keys(latest) as (keyof typeof latest)[])
        if (!dirty.current.has(key)) Object.assign(next, { [key]: latest[key] })
      return JSON.stringify(next) === JSON.stringify(current) ? current : next
    })
  }, [incoming])
  const [initiativeMode, setInitiativeMode] = useState<TokenInitiative>(
    settings.tokenInitiative,
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const change = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => {
    if (key === "hp" && !dirty.current.has(key)) hpStart.current = initial.hp
    dirty.current.add(key)
    setDraft(current => ({ ...current, [key]: value }))
  }
  const save = async (add: boolean) => {
    setSaving(true)
    setError("")
    try {
      const patch: TokenProfilePatch = {}
      if (dirty.current.has("name")) patch.name = draft.name.trim()
      for (const key of ["hp", "maxHp", "tempHp", "ac", "bonus"] as const)
        if (dirty.current.has(key)) {
          if (!draft[key].trim()) throw new Error("Заполните числовые поля карточки.")
          patch[key] = Number(draft[key])
        }
      if (dirty.current.has("initiative"))
        patch.initiative = draft.initiative.trim() ? Number(draft.initiative) : null
      if (dirty.current.has("faction")) patch.faction = draft.faction
      if (dirty.current.has("rollMode")) patch.rollMode = draft.rollMode || null
      if (dirty.current.has("lss")) {
        const address = draft.lss.trim()
        if (!address) patch.lss = null
        else {
          const link = normalizeLssLink({
            url: address,
            sync: true,
            provider: "character-api",
          })
          if (!link || !/^[a-f\d]{24}$/iu.test(link.characterId))
            throw new Error("Укажите ссылку на персонажа LSS или его ID из 24 символов.")
          patch.lss = link
        }
      }
      await onSave(
        patch,
        hpStart.current === undefined ? undefined : { lssHpBase: hpStart.current },
      )
      if (add && !combatant) await onAdd(initiativeMode)
      onClose()
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось сохранить карточку токена.",
      )
    } finally {
      setSaving(false)
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save(false)
  }
  return (
    <form
      className={`token-editor${inline ? " inline" : ""}`}
      aria-label={`Карточка токена ${item.name || "Без имени"}`}
      onSubmit={submit}
    >
      <div className="section-title">
        <h3>Карточка токена</h3>
        {!inline && (
          <button
            type="button"
            className="quiet"
            onClick={onClose}
            disabled={saving}
            aria-label="Закрыть карточку токена"
          >
            Закрыть
          </button>
        )}
      </div>
      <p className="token-editor-note">
        {combatant
          ? "Показатели связаны с токеном и общим списком боя."
          : "Сохраните параметры на токене перед добавлением в бой."}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <fieldset disabled={disabled || saving}>
        <label>
          Имя токена
          <input
            required
            maxLength={200}
            value={draft.name}
            onChange={event => change("name", event.target.value)}
          />
        </label>
        <div className="settings-grid">
          {(
            [
              ["hp", "Текущие ХП", 0, 1_000_000],
              ["maxHp", "Максимальные ХП", 1, 1_000_000],
              ["tempHp", "Временные ХП", 0, 1_000_000],
              ["ac", "Класс защиты", 0, 40],
              ["bonus", "Бонус инициативы", -10000, 10000],
            ] as const
          ).map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              {key === "bonus" && linkedLss && " · LSS"}
              <input
                required
                type="number"
                disabled={
                  linkedLss &&
                  (key === "maxHp" ||
                    key === "bonus" ||
                    key === "ac" ||
                    ((key === "hp" || key === "tempHp") && syncStopped) ||
                    (key === "hp" && unavailable.includes("hp")) ||
                    (key === "tempHp" && unavailable.includes("tempHp")))
                }
                min={min}
                max={max}
                value={
                  key === "bonus" && linkedLss
                    ? initial.lss?.initiativeBonus ?? ""
                    : linkedLss &&
                        (((key === "hp" || key === "maxHp") &&
                          unavailable.includes("hp")) ||
                          (key === "ac" && unavailable.includes("ac")) ||
                          (key === "tempHp" && unavailable.includes("tempHp")))
                      ? ""
                      : draft[key]
                }
                placeholder={
                  key === "bonus" && linkedLss
                    ? "Из листа"
                    : linkedLss && unavailable.length
                      ? "Недоступно"
                      : undefined
                }
                onChange={event => change(key, event.target.value)}
              />
            </label>
          ))}
          <label>
            Инициатива
            <input
              type="number"
              min={-1_000_000}
              max={1_000_000}
              placeholder="Не задана"
              value={draft.initiative}
              onChange={event => change("initiative", event.target.value)}
            />
          </label>
          <label>
            Сторона
            <select
              aria-label="Сторона"
              disabled={!gm && settings.hideNpcStats}
              value={draft.faction}
              onChange={event => change("faction", event.target.value as "pc" | "npc")}
            >
              <option value="pc">Персонаж</option>
              <option value="npc">NPC</option>
            </select>
          </label>
          <label>
            Бросок этого токена
            <select
              aria-label="Бросок этого токена"
              value={draft.rollMode}
              onChange={event =>
                change("rollMode", event.target.value as typeof draft.rollMode)
              }
            >
              <option value="">По настройкам комнаты</option>
              <option value="normal">Обычный</option>
              <option value="advantage">Преимущество</option>
              <option value="disadvantage">Помеха</option>
            </select>
          </label>
        </div>
        {canLinkLss && roster.characters && roster.characters.length > 0 && (
          <label>
            Выбрать персонажа комнаты LSS
            <select
              value={
                roster.characters.some(
                  character => character.characterId === selectedCharacter,
                )
                  ? selectedCharacter
                  : ""
              }
              onChange={event => change("lss", event.target.value)}
            >
              <option value="">Не выбран</option>
              {roster.characters.map(character => (
                <option key={character.characterId} value={character.characterId}>
                  {character.name} · {character.characterId.slice(-6)}
                </option>
              ))}
            </select>
          </label>
        )}
        {canLinkLss && roster.connected && roster.characters?.length === 0 && (
          <p className="token-editor-note">
            В комнате LSS пока нет персонажей. Игрок может подключить лист по коду
            комнаты.
          </p>
        )}
        <label>
          Персонаж LSS
          <input
            type="text"
            value={draft.lss}
            disabled={!canLinkLss}
            placeholder="Ссылка на лист или ID персонажа"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={lssHelpId}
            onChange={event => change("lss", event.target.value)}
          />
        </label>
        <p id={lssHelpId} className="token-editor-note">
          {canLinkLss
            ? "Связь с листом сохранится на токене. Подключите комнату LSS в настройках боя."
            : "Привязку листа устанавливает ведущий."}
        </p>
        {canLinkLss && initial.lss && initial.lss.provider !== "character-api" && (
          <button type="button" onClick={() => change("lss", draft.lss)}>
            Подготовить сохранённую ссылку для Character API
          </button>
        )}
        {linkedLss && removed && (
          <p className="token-editor-note">
            Токен убран из боя. Чтобы снова получать показатели из LSS, верните его в бой.
          </p>
        )}
        {linkedLss && !syncStopped && (
          <p className="token-editor-note">
            Максимум ХП и основное КЗ берутся из листа LSS. Разница с исходным значением
            текущих ХП отправляется как урон или лечение; урон сначала расходует временные
            ХП.
          </p>
        )}
        <TemporaryAcControl
          name={initial.name}
          effect={initial.temporaryAc}
          disabled={disabled || saving}
          onChange={temporaryAc => onSave({ temporaryAc })}
        />
        {!combatant && (
          <label>
            При добавлении в бой
            <select
              aria-label="При добавлении в бой"
              value={initiativeMode}
              onChange={event => setInitiativeMode(event.target.value as TokenInitiative)}
            >
              <option value="manual">Взять инициативу из карточки</option>
              <option value="roll">Бросить инициативу</option>
              <option value="empty">Добавить без инициативы</option>
            </select>
          </label>
        )}
        <div className="token-editor-actions">
          <button type="submit" className="primary">
            {saving ? "Сохраняем…" : "Сохранить карточку"}
          </button>
          {!combatant && (
            <button type="button" onClick={() => void save(true)}>
              Сохранить и добавить в бой
            </button>
          )}
        </div>
      </fieldset>
    </form>
  )
}

function draftFromProfile(profile: TokenProfile) {
  return {
    name: profile.name,
    hp: String(profile.hp),
    maxHp: String(profile.maxHp),
    tempHp: String(profile.tempHp ?? 0),
    ac: String(profile.ac),
    bonus: String(profile.bonus),
    initiative: profile.initiative === null ? "" : String(profile.initiative),
    faction: profile.faction,
    rollMode: (profile.rollMode ?? "") as NonNullable<TokenProfile["rollMode"]> | "",
    lss: profile.lss?.url ?? "",
  }
}
