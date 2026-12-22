import type { Snapshot } from "./types"
import { normalizeLssLink } from "./lss"
import { readTokenProfile, storedTokenProfile } from "./tokenData"
import { isOwnCharacter, statsHidden } from "./visibility"

// Resolve from the viewer's live scene, including while a modal stays open.
// The route contains only the token ID, never the character link or GM credentials.
export function tokenView(snapshot: Snapshot, tokenId: string) {
  const { actor } = snapshot
  if (!actor || !snapshot.ready || snapshot.loading) return null
  const gm = actor.role === "GM"
  const item = snapshot.items.find(
    t =>
      t.id === tokenId &&
      t.type === "IMAGE" &&
      ["CHARACTER", "MOUNT"].includes(t.layer) &&
      (gm || t.visible),
  )
  if (!item) return null
  const combatant = snapshot.combatants.find(c => c.tokenId === tokenId)
  const saved = combatant ?? snapshot.tokenProfiles[tokenId]
  const profile = saved ?? readTokenProfile(item, gm ? "npc" : "pc")
  const prepared = !!(saved ?? storedTokenProfile(item))
  const hidden = statsHidden(snapshot, profile, item)
  const link = hidden ? null : normalizeLssLink(profile.lss)
  return {
    item,
    combatant,
    profile,
    gm,
    prepared,
    hidden,
    estimate: hidden && combatant ? snapshot.estimates?.[combatant.id] : undefined,
    link,
    // Legacy manual links may point to a non-digital sheet. Keep those as links.
    embed:
      !!link &&
      (link.provider === "character-api" || /^[a-f0-9]{24}$/i.test(link.characterId)),
    own: !gm && isOwnCharacter(snapshot, profile, item),
    active: snapshot.turn.active && snapshot.turn.combatantId === combatant?.id,
  }
}

export type TokenView = NonNullable<ReturnType<typeof tokenView>>
