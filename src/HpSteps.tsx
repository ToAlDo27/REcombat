import "./hp-steps.css"

export function HpSteps({
  name,
  disabled,
  change,
}: {
  name: string
  disabled?: boolean
  change: (delta: number) => void
}) {
  return (
    <div className="hp-steps">
      <button
        type="button"
        disabled={disabled}
        aria-label={"Уменьшить ХП " + name}
        onClick={() => change(-1)}
      >
        −1
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-label={"Увеличить ХП " + name}
        onClick={() => change(1)}
      >
        +1
      </button>
    </div>
  )
}
