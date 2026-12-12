import {
  createLssAuthorizationRequest,
  LSS_CLIENT_DOMAIN,
  LSS_CLIENT_ORIGIN,
} from "./lssCharacterAuth"
import { LssSessionVault, parseLssCallback, type LssSession } from "./lssSession"

/** Must be called directly from a click so browsers permit the authorization popup. */
export function connectLss(options: {
  externalRoomId: string
  gmId: string
  roomId?: string
}): Promise<LssSession> {
  // The registered callback can only deliver its response to a same-origin opener.
  if (location.origin !== LSS_CLIENT_ORIGIN)
    return Promise.reject(
      new Error(
        `С этого адреса подключить LSS нельзя. В Owlbear выберите версию REcombat с домена ${LSS_CLIENT_DOMAIN}.`,
      ),
    )
  const popup = window.open("about:blank", "_blank", "popup,width=600,height=720")
  if (!popup)
    return Promise.reject(new Error("Разрешите всплывающее окно для подключения LSS."))
  return createLssAuthorizationRequest(options)
    .then(request =>
      new Promise<{ code: string }>((resolve, reject) => {
        const cleanup = () => {
          window.removeEventListener("message", receive)
          clearTimeout(timeout)
          clearInterval(closedCheck)
        }
        const receive = (event: MessageEvent) => {
          const result = parseLssCallback(event, {
            origin: LSS_CLIENT_ORIGIN,
            popup,
            state: request.state,
          })
          if (!result) return
          cleanup()
          popup.close()
          if ("error" in result) reject(new Error("Доступ к комнате LSS не подтверждён."))
          else resolve(result)
        }
        const timeout = window.setTimeout(() => {
          cleanup()
          popup.close()
          reject(new Error("Время подключения LSS истекло. Попробуйте ещё раз."))
        }, 180_000)
        const closedCheck = window.setInterval(() => {
          if (!popup.closed) return
          cleanup()
          reject(new Error("Окно LSS закрыто. Чтобы подключиться, попробуйте ещё раз."))
        }, 500)
        window.addEventListener("message", receive)
        try {
          popup.location.href = request.url
        } catch {
          cleanup()
          reject(new Error("Не удалось открыть авторизацию LSS. Попробуйте ещё раз."))
        }
      }).then(({ code }) =>
        new LssSessionVault(options.externalRoomId, options.gmId).exchange({
          roomId: options.roomId,
          code,
          verifier: request.verifier,
        }),
      ),
    )
    .catch(error => {
      popup.close()
      throw error
    })
}
