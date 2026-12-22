import { tokenBadges } from "./tokenBadges"
import { statsHidden } from "./visibility"
import { conditionBadges } from "./conditionBadges"
import { withAutoUnconscious } from "./conditions"
import OBR, { type Item } from "@owlbear-rodeo/sdk"
import { localOverlays, type OverlayTools } from "./localOverlays"
import { PREFIX, type Snapshot } from "./types"
import { normalizeTokenProfile, readTokenProfile, TOKEN_DATA_KEY } from "./tokenData"

const MARKER = `${PREFIX}/overlay`
type OverlaySdk = Pick<typeof OBR, "scene">

async function build(snapshot: Snapshot, { base, getBounds }: OverlayTools) {
  const tokens = new Map(snapshot.items.map(item => [item.id, item]))
  const desired: Item[] = []
  const participants = [...snapshot.combatants]
  const removed = new Set(snapshot.removedTokenIds)
  for (const token of snapshot.items) {
    if (
      removed.has(token.id) ||
      token.type !== "IMAGE" ||
      !["CHARACTER", "MOUNT"].includes(token.layer) ||
      participants.some(c => c.tokenId === token.id)
    )
      continue
    const saved = token.metadata[TOKEN_DATA_KEY]
    const profile =
      snapshot.tokenProfiles?.[token.id] ??
      (saved &&
      typeof saved === "object" &&
      "schema" in saved &&
      saved.schema === 1 &&
      normalizeTokenProfile(saved)
        ? readTokenProfile(token)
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
      const hideStats = statsHidden(snapshot, combatant, token)
      const estimate =
        hideStats && snapshot.actor?.role === "PLAYER"
          ? snapshot.estimates?.[combatant.id]
          : undefined
      const showHp =
        snapshot.settings.showHp &&
        (!hideStats || !!snapshot.settings.gmMode || combatant.statsHidden === true)
      const showAc =
        snapshot.settings.showAc && (!hideStats || estimate?.ac !== undefined)
      const active =
        snapshot.settings.highlight &&
        snapshot.turn.active &&
        snapshot.turn.combatantId === combatant.id
      const effects = withAutoUnconscious(combatant).conditions ?? []
      const conditions = effects
      if (!showHp && !showAc && !active && !conditions.length) return
      const box = await getBounds(token)
      const unavailable =
        combatant.lss?.provider === "character-api" ? combatant.lss.unavailable ?? [] : []
      desired.push(
        ...tokenBadges(
          box,
          {
            ...combatant,
            hp: unavailable.includes("hp") ? null : combatant.hp,
            maxHp: unavailable.includes("hp") ? null : combatant.maxHp,
            tempHp: unavailable.includes("tempHp") ? null : combatant.tempHp,
            ac: unavailable.includes("ac") ? null : combatant.ac,
          },
          showHp,
          showAc,
          active,
          (kind, position) => base(snapshot, token, kind, position),
          hideStats,
          estimate,
        ),
        ...conditionBadges(box, conditions, (kind, position) =>
          base(snapshot, token, kind, position),
        ),
      )
    }),
  )
  return desired
}

export function createOverlayRenderer(sdk: OverlaySdk = OBR) {
  return localOverlays(MARKER, build, sdk)
}
