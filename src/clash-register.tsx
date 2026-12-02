import { useEffect, useRef, useState, type ClipboardEvent } from "react"
import { createRoot } from "react-dom/client"
import OBR from "@owlbear-rodeo/sdk"
import { AudioControls } from "./AudioControls"
import {
  emptyView,
  fields,
  titles,
  parseCell,
  watchClash,
  type Row,
  type Field,
  type Edit,
} from "./clashScene"
import { submitEdits } from "./clashEdits"
import { HpSteps } from "./HpSteps"
import { ClashDamage } from "./ClashDamage"
import "./clash.css"

function Cell({
  row,
  field,
  save,
  paste,
}: {
  row: Row
  field: Field
  save: (edits: Edit[]) => void
  paste: (event: ClipboardEvent<HTMLInputElement>) => boolean
}) {
  const saved = String(row.values[field] ?? "")
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState("")
  const cancelled = useRef(false)
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    if (draft === null) return
    try {
      const edit = parseCell(row.item.id, field, draft)
      if (edit.field !== field || edit.value !== row.values[field]) save([edit])
      setDraft(null)
      setError("")
    } catch (cause) {
      setError((cause as Error).message)
    }
  }
  return (
    <>
      <input
        aria-label={titles[field] + " " + row.name}
        data-field={field}
        inputMode="numeric"
        autoComplete="off"
        value={draft ?? saved}
        aria-invalid={!!error}
        onChange={event => {
          setDraft(event.target.value)
          setError("")
        }}
        onBlur={commit}
        onPaste={event => {
          if (paste(event)) {
            setDraft(null)
            setError("")
          }
        }}
        onKeyDown={event => {
          if (event.key === "Escape") {
            cancelled.current = true
            setDraft(null)
            setError("")
            event.currentTarget.blur()
          }
          if (event.key === "Enter") {
            const next = event.currentTarget
              .closest("tr")
              ?.nextElementSibling?.querySelector<HTMLInputElement>(
                'input[data-field="' + field + '"]',
              )
            event.currentTarget.blur()
            next?.focus()
            next?.select()
          }
        }}
      />
      {field === "hp" && (
        <HpSteps
          name={row.name}
          change={delta =>
            save([{ id: row.item.id, field: delta < 0 ? "damage" : "heal", value: 1 }])
          }
        />
      )}
      {error && <small role="alert">{error}</small>}
    </>
  )
}

function Register() {
  const [view, setView] = useState(emptyView)
  const latest = useRef(view)
  const [error, setError] = useState("")
  const [pending, setPending] = useState(0)
  const [marks, setMarks] = useState<string[]>([])
  useEffect(
    () =>
      OBR.isAvailable
        ? watchClash(next => {
            latest.current = next
            setMarks(current =>
              current.filter(id =>
                next.rows.some(r => r.item.id === id && !r.hiddenStats),
              ),
            )
            setView(next)
          })
        : undefined,
    [],
  )
  const save = (edits: Edit[]) => {
    setError("")
    setPending(n => n + 1)
    void submitEdits(edits, latest.current)
      .catch(e =>
        setError(
          e instanceof Error ? e.message : "Не удалось сохранить значения в Owlbear.",
        ),
      )
      .finally(() => setPending(n => n - 1))
  }
  function paste(
    event: ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    field: Field,
  ) {
    const raw = event.clipboardData.getData("text").replace(/\r/g, "").trimEnd()
    if (!/[\n\t]/.test(raw)) return false
    event.preventDefault()
    try {
      const edits: Edit[] = []
      for (const [dy, line] of raw.split("\n").entries()) {
        const row = view.rows[rowIndex + dy]
        for (const [dx, cell] of line.split("\t").entries()) {
          if (!cell.trim()) continue
          const target = fields[fields.indexOf(field) + dx]
          if (!row || !target) throw new Error("Блок выходит за границы регистра.")
          edits.push(parseCell(row.item.id, target, cell))
        }
      }
      if (edits.length) save(edits)
      return true
    } catch (cause) {
      setError((cause as Error).message)
      return false
    }
  }
  return (
    <main className="clash-register">
      <header>
        <h1>Регистр CLASH</h1>
        {view.ready && view.rows.length > 0 && <span>Раунд {view.round}</span>}
      </header>
      {!OBR.isAvailable ? (
        <p>Откройте регистр в комнате Owlbear с включённым Clash!.</p>
      ) : !view.ready ? (
        <p>{view.error ?? "Ожидаем открытую сцену Owlbear…"}</p>
      ) : !view.rows.length ? (
        <p>
          В CLASH нажмите правой кнопкой на токен и выберите <b>Add to Clash!</b>.
          Участник появится здесь.
        </p>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Токен</th>
                <th title="Инициатива">Иниц.</th>
                <th>ХП</th>
                <th>Макс.</th>
                <th>КЗ</th>
                <th title="Временные ХП">Врем.</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row, index) => (
                <tr
                  key={view.sceneKey + row.item.id}
                  className={row.item.id === view.activeId ? "current" : ""}
                >
                  <th scope="row">
                    {!row.hiddenStats && (
                      <input
                        type="checkbox"
                        className="damage-target"
                        aria-label={"Отметить " + row.name + " для урона"}
                        checked={marks.includes(row.item.id)}
                        onChange={event => {
                          const checked = event.target.checked
                          setMarks(prev =>
                            checked
                              ? [...prev, row.item.id]
                              : prev.filter(id => id !== row.item.id),
                          )
                        }}
                      />
                    )}
                    {row.item.id === view.activeId && <b aria-label="Текущий ход">!</b>}{" "}
                    {row.name}
                  </th>
                  {fields.map(field => (
                    <td key={field}>
                      {row.hiddenStats && field !== "initiative" ? (
                        "—"
                      ) : (
                        <Cell
                          row={row}
                          field={field}
                          save={save}
                          paste={event => paste(event, index, field)}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <ClashDamage key={view.sceneKey} view={view} marked={marks} />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {pending > 0 && <small role="status">Сохранение…</small>}
      {OBR.isAvailable && <AudioControls />}
    </main>
  )
}
createRoot(document.getElementById("root")!).render(<Register />)
