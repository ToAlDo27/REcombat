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

export function HealthBar({ c, hidden }: { c: TokenProfile; hidden: boolean }) {
  const { hp, temp } = stats(c)
  if (hp === null) return <span className="hp-missing">—</span>
  const fraction = Math.min(1, hp / c.maxHp)
  return (
    <span
      className={`health-line${isCriticalHp(fraction) ? " critical" : ""}`}
      aria-hidden="true"
    >
      <i style={{ width: `${100 * fraction}%` }} />
      {!hidden && !!temp && (
        <b style={{ width: `${100 * Math.min(1, temp / c.maxHp)}%` }} />
      )}
    </span>
  )
}
