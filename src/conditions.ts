import type {
  ConditionEffect,
  ConditionId,
  ConditionPatch,
  ConditionTiming,
} from "./types"

/** D&D 2014 conditions. Curse is a separately labelled effect, not a rule condition. */
export const CONDITIONS: ReadonlyArray<{
  id: ConditionId
  name: string
  badge: string
  description: string
  effect?: boolean
}> = [
  {
    id: "blinded",
    name: "Ослеплён",
    badge: "ОСЛ",
    description:
      "Не видит; проверки, требующие зрения, проваливаются. Атаки зависят от состояния зрения.",
  },
  {
    id: "charmed",
    name: "Очарован",
    badge: "ОЧР",
    description:
      "Не может атаковать очаровавшего или вредить ему способностями; тому проще влиять на него.",
  },
  {
    id: "deafened",
    name: "Оглох",
    badge: "ОГЛ",
    description: "Не слышит и проваливает проверки, требующие слуха.",
  },
  {
    id: "exhaustion",
    name: "Истощение",
    badge: "ИСТ",
    description:
      "Шесть уровней с накопительными последствиями; шестой уровень означает смерть.",
  },
  {
    id: "frightened",
    name: "Испуган",
    badge: "ИСП",
    description:
      "При виде источника страха атаки и проверки с помехой; добровольно приближаться к нему нельзя.",
  },
  {
    id: "grappled",
    name: "Схвачен",
    badge: "СХВ",
    description: "Скорость равна нулю; состояние заканчивается, если хватка прервана.",
  },
  {
    id: "incapacitated",
    name: "Недееспособен",
    badge: "НЕД",
    description: "Не может совершать действия и реакции.",
  },
  {
    id: "invisible",
    name: "Невидим",
    badge: "НЕВ",
    description:
      "Его невозможно увидеть без особых чувств или магии; действуют особые правила атак.",
  },
  {
    id: "paralyzed",
    name: "Парализован",
    badge: "ПАР",
    description:
      "Недееспособен, не может двигаться и говорить; автоматически проваливает спасброски Силы и Ловкости.",
  },
  {
    id: "petrified",
    name: "Окаменел",
    badge: "КАМ",
    description: "Превращён в камень, недееспособен и не осознаёт происходящее.",
  },
  {
    id: "poisoned",
    name: "Отравлен",
    badge: "ЯД",
    description: "Броски атаки и проверки характеристик совершаются с помехой.",
  },
  {
    id: "prone",
    name: "Лежит ничком",
    badge: "НИЦ",
    description:
      "Может ползти или встать, потратив движение; преимущества атак зависят от дистанции.",
  },
  {
    id: "restrained",
    name: "Опутан",
    badge: "ОПТ",
    description:
      "Скорость равна нулю; атаки и спасброски Ловкости с помехой, атаки по нему — с преимуществом.",
  },
  {
    id: "stunned",
    name: "Оглушён",
    badge: "ОГШ",
    description:
      "Недееспособен, не может двигаться, говорит с трудом; проваливает спасброски Силы и Ловкости.",
  },
  {
    id: "unconscious",
    name: "Без сознания",
    badge: "БЕЗ",
    description:
      "Недееспособен, падает ничком, не может двигаться и говорить и не осознаёт происходящее.",
  },
  {
    id: "cursed",
    name: "Проклят",
    badge: "ПРК",
    effect: true,
    description: "Последствия зависят от конкретного проклятия и определяются ведущим.",
  },
]

export const conditionDefinition = (id: ConditionId) =>
  CONDITIONS.find(condition => condition.id === id)!

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max

/** Validate portable metadata and journal entries before using them on a scene. */
export function normalizeCondition(value: unknown): ConditionEffect | null {
  if (!record(value)) return null
  if (
    typeof value.id !== "string" ||
    !value.id ||
    value.id.length > 200 ||
    !CONDITIONS.some(condition => condition.id === value.condition) ||
    typeof value.source !== "string" ||
    value.source.length > 80 ||
    typeof value.timing !== "string" ||
    !["round", "start", "end"].includes(value.timing)
  )
    return null
  if (value.duration === null) {
    if (value.remaining !== null) return null
  } else if (!whole(value.duration, 1, 999) || !whole(value.remaining, 1, value.duration))
    return null
  if (value.condition === "exhaustion" && !whole(value.level, 1, 6)) return null
  if (value.condition !== "exhaustion" && value.level !== undefined) return null
  return {
    id: value.id,
    condition: value.condition as ConditionId,
    source: value.source.trim(),
    duration: value.duration as number | null,
    remaining: value.remaining as number | null,
    timing: value.timing as ConditionTiming,
    ...(value.condition === "exhaustion" ? { level: value.level as number } : {}),
  }
}

export function normalizeConditionPatch(value: unknown): ConditionPatch | null {
  if (!record(value)) return null
  const patch: ConditionPatch = {}
  if ("source" in value) {
    if (typeof value.source !== "string" || value.source.length > 80) return null
    patch.source = value.source.trim()
  }
  if ("duration" in value) {
    if (value.duration !== null && !whole(value.duration, 1, 999)) return null
    patch.duration = value.duration as number | null
  }
  if ("timing" in value) {
    if (
      typeof value.timing !== "string" ||
      !["round", "start", "end"].includes(value.timing)
    )
      return null
    patch.timing = value.timing as ConditionTiming
  }
  if ("level" in value) {
    if (!whole(value.level, 1, 6)) return null
    patch.level = value.level
  }
  return patch
}

export const conditionTimingLabel = (timing: ConditionTiming) =>
  timing === "start" ? "начало хода" : timing === "end" ? "конец хода" : "смена раунда"
