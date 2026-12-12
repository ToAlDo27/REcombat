import { useEffect, useState } from "react"
import OBR from "@owlbear-rodeo/sdk"
import { parseLssRoster, type LssRosterEntry } from "./lssCharacterApi"
import { LSS_LOCAL_CONTROL } from "./lssProtocol"

// The SDK unsubscribes the entire frame from a channel. Keep one subscription
// while the connection panel and an inline token editor are both using it.
type Listener = (event: { connectionId: string; data: unknown }) => void
const listeners = new Set<Listener>()
let unsubscribe: (() => void) | undefined
export function listenToLss(listener: Listener) {
  listeners.add(listener)
  unsubscribe ??= OBR.broadcast.onMessage(LSS_LOCAL_CONTROL, event => {
    for (const callback of listeners) callback(event)
  })
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      unsubscribe?.()
      unsubscribe = undefined
    }
  }
}

/** Only this GM's background shares the roster with their own editor frames. */
export function useLssRoster(enabled: boolean) {
  const [roster, setRoster] = useState<{
    connected: boolean
    characters: LssRosterEntry[] | null
  }>({
    connected: false,
    characters: null,
  })
  useEffect(() => {
    if (!enabled) return
    let active = true
    let connectionId = ""
    const stop = listenToLss(event => {
      if (
        !active ||
        !connectionId ||
        event.connectionId !== connectionId ||
        !event.data ||
        typeof event.data !== "object"
      )
        return
      const data = event.data as {
        type?: unknown
        characters?: unknown
        connected?: unknown
      }
      if (data.type !== "roster") return
      const characters =
        data.characters === null ? null : parseLssRoster({ characters: data.characters })
      if (data.characters !== null && characters === null) return
      setRoster({ connected: data.connected === true, characters })
    })
    void OBR.player
      .getConnectionId()
      .then(id => {
        if (!active) return
        connectionId = id
        return OBR.broadcast.sendMessage(
          LSS_LOCAL_CONTROL,
          { type: "query-roster" },
          { destination: "LOCAL" },
        )
      })
      .catch(() => undefined)
    return () => {
      active = false
      stop()
    }
  }, [enabled])
  return roster
}
