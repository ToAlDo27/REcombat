import { zipSync, strToU8 } from "fflate"
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs"
import { execFileSync } from "node:child_process"
let revision = "development"
try {
  revision = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim()
} catch {
  /* Local preview before the first commit. */
}
copyFileSync("LICENSE", "dist/LICENSE.txt")
copyFileSync("src/assets/SOURCES.txt", "dist/SOUND_SOURCES.txt")
const dependencies = [
  "@owlbear-rodeo/sdk",
  "@longstoryshort/vtt-sdk",
  "events",
  "immer",
  "js-base64",
  "uuid",
  "react",
  "react-dom",
  "scheduler",
  "loose-envify",
  "js-tokens",
]
writeFileSync(
  "dist/THIRD_PARTY_LICENSES.txt",
  dependencies
    .map(name => {
      const directory = `node_modules/${name}`
      const pkg = JSON.parse(readFileSync(`${directory}/package.json`, "utf8"))
      const license = readdirSync(directory).find(file =>
        /^(license|licence|copying)(\.|$)/i.test(file),
      )
      if (!license) throw new Error(`Missing license for ${name}`)
      return `${name} ${pkg.version}\n${"=".repeat(50)}\n${readFileSync(
        `${directory}/${license}`,
        "utf8",
      )}\n`
    })
    .join("\n"),
)
writeFileSync(
  "dist/SOURCE.txt",
  `REcombat by ToAlDo27\nSource code: https://github.com/ToAlDo27/REcombat\nRevision: ${revision}\nLicense: MIT (LICENSE.txt)\nThanks to Clash! for ideas that shaped the combat workflow. https://extensions.owlbear.rodeo/clash\nThanks to the Long Story Short (LSS) team for access to the Character API and help with the integration. https://longstoryshort.app/\n`,
)

// Distribute compiled pages only. The downloaded manifest targets the root of
// an HTTPS server, while the two published manifests retain their Pages paths.
const notices = [
  "LICENSE.txt",
  "SOURCE.txt",
  "SOUND_SOURCES.txt",
  "THIRD_PARTY_LICENSES.txt",
]
mkdirSync("dist/downloads", { recursive: true })
const editions = [["RU", "dist"]]
if (process.argv.includes("--english")) editions.push(["EN", "dist/en"])
for (const [language, dir] of editions) {
  if (language === "EN")
    for (const name of notices) copyFileSync("dist/" + name, dir + "/" + name)
  const manifest = JSON.parse(readFileSync(dir + "/manifest.json", "utf8"))
  manifest.icon = "/icon.svg"
  manifest.action.icon = "/action.svg"
  manifest.action.popover = "/"
  manifest.background_url = "/background.html"
  const files = { "manifest.json": strToU8(JSON.stringify(manifest, null, 2) + "\n") }
  for (const name of [
    ...notices,
    ...readdirSync(dir).filter(
      name => /\.(?:html|svg)$/u.test(name) && !name.startsWith("clash"),
    ),
    ...readdirSync(dir + "/assets")
      .filter(name => !name.startsWith("clash"))
      .map(name => "assets/" + name),
  ])
    files[name] = readFileSync(dir + "/" + name)
  writeFileSync(
    "dist/downloads/REcombat-" + language + ".zip",
    zipSync(files, { level: 6 }),
  )
}
