import OBR from "@owlbear-rodeo/sdk"
import { PREFIX } from "./types"

export const ROUND_MODAL_ID = `${PREFIX}/round-announcement`
type RoundSdk = Pick<typeof OBR, "modal">

/** Local, pointer-transparent announcement; the tracker can remain closed. */
export function createRoundAnnouncer(sdk: RoundSdk = OBR) {
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let queue = Promise.resolve()
  let destroyed = false
  const close = () => sdk.modal.close(ROUND_MODAL_ID).catch(() => undefined)

  const clear = () => {
    generation++
    clearTimeout(timer)
    queue = queue.catch(() => undefined).then(close)
  }
  return {
    show(from: number, to: number, withIntro: boolean, initial = false) {
      const current = ++generation
      clearTimeout(timer)
      queue = queue
        .catch(() => undefined)
        .then(async () => {
          await close()
          if (destroyed || current !== generation) return
          const url = new URL("round.html", document.baseURI)
          url.searchParams.set("from", String(from))
          url.searchParams.set("to", String(to))
          if (withIntro) url.searchParams.set("intro", "1")
          if (initial) url.searchParams.set("initial", "1")
          await sdk.modal.open({
            id: ROUND_MODAL_ID,
            url: url.href,
            width: 310,
            height: 248,
            hideBackdrop: true,
            hidePaper: true,
            disablePointerEvents: true,
          })
          if (destroyed || current !== generation) return
          timer = setTimeout(
            () => {
              queue = queue
                .catch(() => undefined)
                .then(() => (current === generation ? close() : undefined))
            },
            withIntro ? 4500 : 3200,
          )
        })
        .catch(error => console.warn("REcombat: не удалось показать новый раунд", error))
    },
    clear,
    destroy() {
      destroyed = true
      clear()
    },
  }
}
