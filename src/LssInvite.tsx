import { useEffect, useRef, useState } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { LSS_INVITATION } from "./lssProtocol"
import { validInvite } from "./lssAutomation"
import { store } from "./store"
import type { Snapshot } from "./types"

export function LssCode({ code, label }: { code: string; label: string }) {
  const field = useRef<HTMLElement>(null)
  const [result, setResult] = useState("")
  useEffect(() => {
    if (!result) return
    const timeout = window.setTimeout(() => setResult(""), 3200)
    return () => clearTimeout(timeout)
  }, [result])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setResult("Скопировано")
    } catch {
      // Owlbear's cross-origin iframe can deny the async Clipboard API.
      const previous = document.activeElement as HTMLElement | null
      const input = document.createElement("textarea")
      input.value = code
      input.readOnly = true
      input.style.cssText = "position:fixed;inset-block-start:0;opacity:0"
      document.body.append(input)
      input.select()
      let copied = false
      try {
        copied = document.execCommand("copy")
      } catch {
        // Keep the manual-copy fallback below.
      } finally {
        input.remove()
        previous?.focus({ preventScroll: true })
      }
      if (copied) {
        setResult("Скопировано")
        return
      }
      const selection = window.getSelection()
      if (field.current && selection) selection.selectAllChildren(field.current)
      setResult("Скопируйте код вручную")
    }
  }
  return (
    <div className="lss-code">
      <span>{label}</span>
      <strong ref={field}>{code}</strong>
      <button type="button" onClick={copy} aria-label="Скопировать код LSS">
        Копировать
      </button>
      {result && <span role="status">{result}</span>}
    </div>
  )
}

/** Only accept a live GM's invitation. No code or session is saved on the player. */
export function LssPlayerInvite({ snapshot }: { snapshot: Snapshot }) {
  const [codes, setCodes] = useState(new Map<string, string>())
  const gms = snapshot.party.filter(row => row.role === "GM")
  const connections = JSON.stringify(gms.map(gm => gm.connectionId).sort())
  useEffect(() => {
    setCodes(new Map())
    if (connections === "[]") return
    const expiry = new Map<string, number>()
    const stop = OBR.broadcast.onMessage(LSS_INVITATION, event => {
      const state = store.getSnapshot()
      const sender = event.connectionId
      if (
        state.actor?.role !== "PLAYER" ||
        !state.party.some(row => row.role === "GM" && row.connectionId === sender)
      )
        return
      const data = event.data as { type?: unknown; code?: unknown } | null
      if (data?.type !== "invite") return
      const code = data.code
      if (code !== "" && !validInvite(code)) return
      window.clearTimeout(expiry.get(sender))
      const remove = () =>
        setCodes(previous => {
          const next = new Map(previous)
          next.delete(sender)
          return next
        })
      if (!code) return remove()
      setCodes(previous => new Map(previous).set(sender, code))
      expiry.set(sender, window.setTimeout(remove, 120_000))
    })
    void OBR.broadcast
      .sendMessage(LSS_INVITATION, { type: "query" }, { destination: "REMOTE" })
      .catch(() => undefined)
    return () => {
      stop()
      expiry.forEach(timer => window.clearTimeout(timer))
    }
  }, [connections])
  const invites = new Map<string, string>()
  for (const gm of gms) {
    const code = codes.get(gm.connectionId)
    if (code) invites.set(code, gm.name)
  }
  if (!invites.size) return null
  return (
    <section className="lss-invite" aria-label="Приглашение Long Story Short">
      {[...invites].map(([code, name]) => (
        <LssCode
          key={code}
          label={invites.size > 1 ? "Код LSS · " + name : "Код LSS"}
          code={code}
        />
      ))}
      <p>
        В листе Long Story Short нажмите на портрет, выберите «Комната» и введите код.
      </p>
    </section>
  )
}
