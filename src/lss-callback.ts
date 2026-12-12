export {}

const params = new URLSearchParams(location.search)
const status = document.getElementById("status")!
const codes = params.getAll("code")
const states = params.getAll("state")
const errors = params.getAll("error")
// Remove the one-time authorization code from the visible address and history.
history.replaceState(null, "", location.pathname)

if (codes.length + states.length + errors.length === 0) {
  status.textContent =
    "Страница возврата LSS готова. Для подключения откройте Long Story Short в панели REcombat в Owlbear Rodeo."
} else if (
  !window.opener ||
  states.length !== 1 ||
  !states[0] ||
  states[0].length > 256 ||
  codes.length + errors.length !== 1 ||
  (codes[0] !== undefined && (!codes[0] || codes[0].length > 2048)) ||
  (errors[0] !== undefined && (!errors[0] || errors[0].length > 256))
) {
  status.textContent = "Не удалось завершить подключение. Начните его заново в REcombat."
} else {
  // The receiving window must additionally verify source, origin and OAuth state.
  window.opener.postMessage(
    {
      type: "com.toaldo27.recombat/lss-oauth-callback",
      state: states[0],
      ...(codes[0] !== undefined ? { code: codes[0] } : { error: errors[0] }),
    },
    location.origin,
  )
  status.textContent = "Вернитесь в REcombat, чтобы завершить подключение."
}
