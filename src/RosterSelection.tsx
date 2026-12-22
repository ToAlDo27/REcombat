import { useEffect, useState } from "react"

export function RosterSelection({
  total,
  ids,
  selectAll,
  remove,
}: {
  total: number
  ids: string[]
  selectAll: (checked: boolean) => void
  remove?: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const selected = ids.length
  const key = JSON.stringify([...ids].sort())
  useEffect(() => setConfirming(false), [key])
  const partial = selected > 0 && selected < total
  return (
    <div className="roster-selection">
      <label>
        <input
          type="checkbox"
          checked={selected === total}
          ref={node => {
            if (node) node.indeterminate = partial
          }}
          aria-label="Выбрать всех"
          onChange={event => selectAll(event.currentTarget.checked)}
        />
        Выбрать всех
        {selected > 0 && (
          <span>
            {selected}/{total}
          </span>
        )}
      </label>
      {remove && (
        <button
          type="button"
          disabled={!selected}
          aria-expanded={confirming}
          onClick={() => setConfirming(!confirming)}
        >
          Убрать из боя
        </button>
      )}
      {confirming && remove && (
        <div className="confirm">
          <span>Убрать из боя ({selected})? Токены на карте и листы LSS сохранятся.</span>
          <button
            type="button"
            onClick={() => {
              setConfirming(false)
              remove()
            }}
          >
            Убрать
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            Отмена
          </button>
        </div>
      )}
    </div>
  )
}
