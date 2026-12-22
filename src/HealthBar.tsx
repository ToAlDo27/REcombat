import type { TokenProfile } from "./types"
import { isCriticalHp } from "./visibility"
import "./health-bar.css"

export function stats(c: TokenProfile) {
  const missing = c.lss?.provider === "character-api" ? c.lss.unavailable ?? [] : []
  return {
    hp: missing.includes("hp") ? null : c.hp,
    temp: missing.includes("tempHp") ? null : c.tempHp ?? 0,
    ac: c.temporaryAc?.value ?? (missing.includes("ac") ? "—" : c.ac),
  }
}

export function HealthBar({
  c,
  hidden,
  estimate,
}: {
  c: TokenProfile
  hidden: boolean
  estimate?: number
}) {
  const { hp, temp } = stats(c)
  const guessed = hidden && estimate !== undefined
  if (hp === null && !guessed) return <span className="hp-missing">—</span>
  const fraction = hp === null ? null : Math.max(0, Math.min(1, hp / c.maxHp))
  return (
    <span
      className={`health-line${isCriticalHp(fraction) ? " critical" : ""}${
        guessed ? " estimated" : ""
      }`}
      aria-hidden={guessed ? undefined : true}
      role={guessed ? "img" : undefined}
      aria-label={guessed ? "Оценка ХП " + estimate : undefined}
    >
      {fraction !== null && <i style={{ width: `${100 * fraction}%` }} />}
      {guessed && <strong className="estimate-value">≈{estimate}</strong>}
      {!hidden && !!temp && (
        <b style={{ width: `${100 * Math.min(1, temp / c.maxHp)}%` }} />
      )}
    </span>
  )
}
