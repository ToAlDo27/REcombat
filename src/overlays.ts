import OBR, { type Label, type Path } from "@owlbear-rodeo/sdk"
import { localOverlays, type OverlayTools } from "./localOverlays"
import { PREFIX, type Snapshot } from "./types"
import { normalizeTokenProfile, TOKEN_DATA_KEY } from "./tokenData"

const MARKER = `${PREFIX}/overlay`
type OverlaySdk = Pick<typeof OBR, "scene">
type Overlay = Label | Path
async function build(snapshot: Snapshot, { base, getBounds }: OverlayTools) {
  const tokens = new Map(snapshot.items.map(item => [item.id, item]))
  const desired: Overlay[] = []
  const participants = [...snapshot.combatants]
  for (const token of snapshot.items) {
    if (
      token.type !== "IMAGE" ||
      !["CHARACTER", "MOUNT"].includes(token.layer) ||
      participants.some(c => c.tokenId === token.id)
    )
      continue
    const saved = token.metadata[TOKEN_DATA_KEY]
    const profile =
      snapshot.tokenProfiles?.[token.id] ??
      (saved && typeof saved === "object" && "schema" in saved && saved.schema === 1
        ? normalizeTokenProfile(saved)
        : null)
    if (profile)
      participants.push({
        ...profile,
        id: `profile:${token.id}`,
        tokenId: token.id,
        ownerId: token.createdUserId,
      })
  }
  await Promise.all(
    participants.map(async combatant => {
      const token = combatant.tokenId ? tokens.get(combatant.tokenId) : undefined
      if (!token || (!token.visible && snapshot.actor?.role !== "GM")) return
      const hideStats =
        snapshot.actor?.role !== "GM" &&
        combatant.faction === "npc" &&
        snapshot.settings.hideNpcStats
      const stats = [
        snapshot.settings.showHp && !hideStats
          ? `ХП ${combatant.hp}/${combatant.maxHp}`
          : "",
        snapshot.settings.showAc && !hideStats ? `КЗ ${combatant.ac}` : "",
      ]
        .filter(Boolean)
        .join("  ·  ")
      const active =
        snapshot.settings.highlight &&
        snapshot.turn.active &&
        snapshot.turn.combatantId === combatant.id
      if (!stats && !active) return
      const box = await getBounds(token)
      if (stats) {
        desired.push({
          ...base(snapshot, token, "stats", { x: box.center.x, y: box.max.y + 8 }),
          type: "LABEL",
          text: {
            plainText: stats,
            richText: [{ type: "paragraph", children: [{ text: stats }] }],
            type: "PLAIN",
            width: "AUTO",
            height: "AUTO",
            style: {
              fontFamily: "Roboto",
              fontSize: 14,
              fontWeight: 700,
              fillColor: combatant.hp <= 0 ? "#fda4af" : "#f8fafc",
              fillOpacity: 1,
              strokeColor: "#111827",
              strokeOpacity: 0,
              strokeWidth: 0,
              textAlign: "CENTER",
              textAlignVertical: "MIDDLE",
              padding: 5,
              lineHeight: 1.1,
            },
          },
          style: {
            backgroundColor: "#111827",
            backgroundOpacity: 0.94,
            cornerRadius: 6,
            pointerWidth: 0,
            pointerHeight: 0,
            minViewScale: 0.45,
            maxViewScale: 1.7,
          },
        })
      }
      if (active) {
        const rx = Math.max(12, box.width / 2 + 9)
        const ry = Math.max(12, box.height / 2 + 9)
        const k = 0.5522847498
        // Explicit path coordinates give an unambiguous center at the host bounds center.
        desired.push({
          ...base(snapshot, token, "turn", box.center),
          type: "PATH",
          fillRule: "nonzero",
          commands: [
            [0, rx, 0],
            [4, rx, ry * k, rx * k, ry, 0, ry],
            [4, -rx * k, ry, -rx, ry * k, -rx, 0],
            [4, -rx, -ry * k, -rx * k, -ry, 0, -ry],
            [4, rx * k, -ry, rx, -ry * k, rx, 0],
            [5],
          ],
          style: {
            fillColor: "#fbbf24",
            fillOpacity: 0.08,
            strokeColor: "#fbbf24",
            strokeOpacity: 1,
            strokeWidth: Math.max(4, Math.min(rx, ry) / 12),
            strokeDash: [],
          },
        })
      }
    }),
  )
  return desired
}

export function createOverlayRenderer(sdk: OverlaySdk = OBR) {
  return localOverlays(MARKER, build, sdk)
}
