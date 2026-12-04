import "./round.css"

const query = new URLSearchParams(location.search)
const round = (name: string) => {
  const value = Number(query.get(name))
  return Number.isInteger(value) && value >= 1 && value <= 1_000_000 ? value : 1
}
const previous = document.getElementById("previous")!
const next = document.getElementById("next")!
const label = document.getElementById("round-label")!
previous.textContent = String(round("from"))
next.textContent = String(round("to"))
label.textContent = `Раунд ${round("to")}`
if (query.get("intro") === "1") document.body.classList.add("with-intro")
if (query.get("initial") === "1") document.body.classList.add("initial")
