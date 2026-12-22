// GitHub Pages replaces the entire site. Keep serving the last approved English
// release from its existing URLs without compiling an English build on RU pushes.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { strFromU8, unzipSync } from "fflate"

const version = "0.9.0"
const digest = "5efebec149da5b5054e29fe8571409e237e1e53963dc014ea715175bf6e78f2b"
const filename = "REcombat-EN.zip"
const ru = JSON.parse(readFileSync("dist/manifest.json", "utf8"))
const base = ru.action.popover + "en/"
assert.ok(!existsSync("dist/en"), "Expected a Russian-only build")
const response = await fetch(
  `https://github.com/ToAlDo27/REcombat/releases/download/v${version}/${filename}`,
  { signal: AbortSignal.timeout(30000) },
)
assert.ok(response.ok, `English archive returned HTTP ${response.status}`)
const zip = new Uint8Array(await response.arrayBuffer())
assert.equal(createHash("sha256").update(zip).digest("hex"), digest)
const { "manifest.json": raw, ...files } = unzipSync(zip)
const manifest = JSON.parse(strFromU8(raw))
assert.equal(manifest.version, version)
assert.ok(files["index.html"] && files["background.html"])

// The self-hosted ZIP uses root-relative paths. Only the Pages manifest needs
// the subdirectory prefix. The archive and all other files stay byte-identical.
manifest.icon = base + "icon.svg"
manifest.action.icon = base + "action.svg"
manifest.action.popover = base
manifest.background_url = base + "background.html"
mkdirSync("dist/en/assets", { recursive: true })
for (const [name, data] of Object.entries(files)) {
  assert.match(name, /^(?:assets\/)?[\w-][\w.-]*$/u)
  writeFileSync("dist/en/" + name, data)
}
writeFileSync("dist/en/manifest.json", JSON.stringify(manifest, null, 2) + "\n")
writeFileSync("dist/downloads/" + filename, zip)
console.log(`Russian release ${ru.version}, retained English release ${version}`)
