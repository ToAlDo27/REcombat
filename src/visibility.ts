import type { Item } from "@owlbear-rodeo/sdk"
import type { Combatant, Settings, Snapshot, TokenProfile } from "./types"
import { isLssParticipant } from "./lssParticipants"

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
  // Explicit GM assignment overrides the map creator and the row owner.
  const token =
    item ??
    (profile.tokenId ? snapshot.items.find(t => t.id === profile.tokenId) : undefined)
  return (
    !!snapshot.actor &&
    snapshot.actor.id ===
      (profile.assignedOwnerId ?? token?.createdUserId ?? profile.ownerId)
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

/** Compact mode reserves scene management for the GM, not visible-target HP actions. */
export function canChangeHealth(snapshot: Snapshot, profile: Combatant): boolean {
  const actor = snapshot.actor
  if (!actor) return false
  if (actor.role === "GM") return true
  const item = profile.tokenId && snapshot.items.find(t => t.id === profile.tokenId)
  if (item && !item.visible) return false
  if (profile.tokenId && !item && !isLssParticipant(profile)) return false
  return snapshot.settings.gmMode
    ? true
    : !statsHidden(snapshot, profile) &&
        (snapshot.settings.playerEdit === "all" ||
          (profile.assignedOwnerId ?? profile.ownerId) === actor.id)
}

export function canRollInitiative(snapshot: Snapshot, profile: Combatant): boolean {
  return (
    snapshot.actor?.role === "GM" ||
    (canChangeHealth(snapshot, profile) && isOwnCharacter(snapshot, profile))
  )
}

export function spectator(snapshot: Snapshot) {
  return !!snapshot.settings.gmMode && snapshot.actor?.role !== "GM"
}
