import { useEffect, useState } from "react"
import {
  chooseInventoryImage,
  inventoryChoices,
  inventoryKey,
  INVENTORY_CHANGED,
} from "./lssInventory"
import { store } from "./store"

export function LssInventoryPicker({
  gmId,
  characterId,
  name,
  placed,
}: {
  gmId: string
  characterId: string
  name: string
  placed: boolean
}) {
  const [image, setImage] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    const refresh = () =>
      setImage(inventoryChoices(inventoryKey(gmId))[characterId]?.name ?? "")
    refresh()
    window.addEventListener("storage", refresh)
    window.addEventListener(INVENTORY_CHANGED, refresh)
    return () => {
      window.removeEventListener("storage", refresh)
      window.removeEventListener(INVENTORY_CHANGED, refresh)
    }
  }, [gmId, characterId])
  const pick = async (clear = false) => {
    setError("")
    setBusy(true)
    try {
      await chooseInventoryImage(store, characterId, clear)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось открыть инвентарь.")
    } finally {
      setBusy(false)
    }
  }
  if (placed && !image) return null
  return (
    <div className="lss-inventory">
      <span>
        {image
          ? (placed ? "Изображение · " : "Перетащите на карту ") + "«" + image + "»"
          : "Без токена"}
      </span>
      {!placed && (
        <button
          type="button"
          onClick={() => pick()}
          disabled={busy}
          aria-label={(image ? "Сменить изображение" : "Из инвентаря") + " для " + name}
        >
          {busy ? "Открываем…" : image ? "Сменить" : "Из инвентаря"}
        </button>
      )}
      {image && (
        <button
          type="button"
          onClick={() => pick(true)}
          disabled={busy}
          aria-label={"Забыть изображение для " + name}
          title="Убрать автоматическую привязку изображения"
        >
          Забыть
        </button>
      )}
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
