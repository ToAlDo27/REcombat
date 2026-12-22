import type { Item } from "@owlbear-rodeo/sdk"
import type { Settings, Snapshot, TokenProfile } from "./types"

type Profile = TokenProfile & { ownerId?: string; tokenId?: string }

// A hidden bar still shows danger. Unknown HP must not look like zero HP.
export function isCriticalHp(fraction: number | null): boolean {
  return fraction !== null && fraction < 0.1
}

// Presentation only. The Owlbear scene journal and token mirrors are shared.
export function hiddenForOthers(profile: TokenProfile, settings: Settings): boolean {
  return profile.statsHidden ?? (profile.faction === "npc" && settings.hideNpcStats)
}

export function isOwnCharacter(
  snapshot: Snapshot,
  profile: Profile,
  item?: Item,
): boolean {
  // A GM may have added a player's token to the tracker. Use its current
  // Owlbear owner first, and the row's owner for characters without a token.
  const token =
    item ??
    (profile.tokenId ? snapshot.items.find(t => t.id === profile.tokenId) : undefined)
  return (
    !!snapshot.actor && snapshot.actor.id === (token?.createdUserId ?? profile.ownerId)
  )
}

export function statsHidden(snapshot: Snapshot, profile: Profile, item?: Item): boolean {
  return (
    snapshot.actor?.role !== "GM" &&
    hiddenForOthers(profile, snapshot.settings) &&
    // Keep the legacy all-NPC setting for scenes without an individual override.
    !(
      (snapshot.settings.gmMode || profile.statsHidden !== undefined) &&
      isOwnCharacter(snapshot, profile, item)
    )
  )
}

export function spectator(snapshot: Snapshot) {
  return !!snapshot.settings.gmMode && snapshot.actor?.role !== "GM"
}
