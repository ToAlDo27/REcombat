import { useEffect, useState } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { lssFrameUrl, normalizeLssLink } from "./lss"
import { sheetId } from "./lssParticipants"
import { readTokenProfile } from "./tokenData"
import { SHEET_WINDOW_ID } from "./tokenWindowApi"
import type { LssLink, Snapshot } from "./types"
import { statsHidden } from "./visibility"

export function LssSheetFrame({ name, link }: { name: string; link: LssLink }) {
  return (
    <iframe
      title={"Лист LSS · " + name}
      src={lssFrameUrl(link)}
      sandbox="allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals"
      allow="clipboard-write"
      referrerPolicy="no-referrer"
    />
  )
}

export function LssSheetWindow({
  snapshot,
  tokenId,
  combatantId,
}: {
  snapshot: Snapshot
  tokenId: string
  combatantId: string
}) {
  const [opened, setOpened] = useState("")
  const row = snapshot.combatants.find(c =>
    tokenId ? c.tokenId === tokenId : c.id === combatantId,
  )
  const itemId = tokenId || row?.tokenId
  const item = itemId
    ? snapshot.items.find(candidate => candidate.id === itemId)
    : undefined
  const profile =
    row ?? (item && (snapshot.tokenProfiles[item.id] ?? readTokenProfile(item)))
  const actor = snapshot.actor
  const hidden =
    actor?.role !== "GM" &&
    ((item && !item.visible) || (profile && statsHidden(snapshot, profile, item)))
  const unavailable =
    !profile ||
    hidden ||
    (tokenId && !item) ||
    (item && (item.type !== "IMAGE" || !["CHARACTER", "MOUNT"].includes(item.layer)))
  const link = profile && sheetId(profile) && normalizeLssLink(profile.lss)
  const key = link && JSON.stringify([snapshot.sceneKey, link.characterId])
  const ready = !!actor && snapshot.ready && !snapshot.loading
  useEffect(() => {
    if (ready && !unavailable && !opened && key) setOpened(key)
  }, [ready, unavailable, opened, key])
  const close = () => void OBR.modal.close(SHEET_WINDOW_ID).catch(() => undefined)
  const valid = ready && !unavailable && profile && link && opened === key
  return (
    <main className="character-sheet" aria-label="Лист персонажа LSS">
      <header>
        <div>
          <strong>{valid ? profile.name : "Лист персонажа"}</strong>
          <span>
            Long Story Short{valid && link.paused && " · Синхронизация на паузе"}
          </span>
        </div>
        {valid && (
          <a href={link.url} target="_blank" rel="noopener noreferrer">
            Открыть в новой вкладке ↗
          </a>
        )}
        <button type="button" aria-label="Закрыть лист" onClick={close}>
          ×
        </button>
      </header>
      {valid ? (
        <LssSheetFrame name={profile.name} link={link} />
      ) : (
        <p role="status">
          {!ready || (!opened && key && !unavailable)
            ? "Открываем лист…"
            : "Лист недоступен или привязка изменилась. Выберите персонажа заново."}
        </p>
      )}
    </main>
  )
}
