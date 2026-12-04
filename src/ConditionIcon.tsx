import { conditionIconSvg } from "./conditionIcons"
import type { ConditionId } from "./types"

/** Decorative inside a labelled control or status indicator. */
export function ConditionIcon({ id }: { id: ConditionId }) {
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
      <path d={conditionIconSvg(id)} />
    </svg>
  )
}
