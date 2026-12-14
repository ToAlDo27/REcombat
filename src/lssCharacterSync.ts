import { parseCharacterSnapshot, type CharacterSnapshotResult } from "./lssCharacterApi"
import { isLssParticipant, lssTarget, sheetId } from "./lssParticipants"
import { readTokenProfile, tokenProfileFromCombatant } from "./tokenData"
import type { CombatStore } from "./store"
import type { TokenProfile, TokenProfilePatch } from "./types"

function snapshotPatch(
  profile: TokenProfile,
  snapshot: Extract<CharacterSnapshotResult, { status: "current" }>,
): TokenProfilePatch | null {
  if (
    !profile.lss ||
    sheetId(profile) !== snapshot.characterId ||
    (profile.lss.snapshotVersion ?? -1) > snapshot.version
  )
    return null
  const patch: TokenProfilePatch = {}
  for (const field of ["hp", "maxHp", "tempHp", "ac"] as const) {
    const next = snapshot.patch[field]
    if (next !== undefined && next !== profile[field]) patch[field] = next
  }
  if (
    !Object.keys(patch).length &&
    !profile.lss.paused &&
    JSON.stringify(profile.lss.statuses) === JSON.stringify(snapshot.statuses) &&
    profile.lss.exhaustion === snapshot.exhaustion &&
    profile.lss.initiativeBonus === snapshot.initiativeBonus &&
    profile.lss.snapshotVersion === snapshot.version &&
    JSON.stringify(profile.lss.unavailable ?? []) ===
      JSON.stringify(snapshot.unavailable ?? [])
  )
    return null
  patch.lss = { ...profile.lss, snapshotVersion: snapshot.version }
  delete patch.lss.paused
  if (snapshot.statuses) patch.lss.statuses = snapshot.statuses
  else delete patch.lss.statuses
  if (snapshot.exhaustion !== undefined) patch.lss.exhaustion = snapshot.exhaustion
  else delete patch.lss.exhaustion
  if (snapshot.initiativeBonus !== undefined)
    patch.lss.initiativeBonus = snapshot.initiativeBonus
  else delete patch.lss.initiativeBonus
  if (snapshot.unavailable?.length) patch.lss.unavailable = snapshot.unavailable
  else delete patch.lss.unavailable
  return patch
}

/**
 * Apply confirmed LSS snapshots through the existing scene journal. The caller
 * owns the authenticated connection and must surface stale/invalid snapshots.
 */
export function createCharacterSnapshotApplier(
  store: CombatStore,
  isApproved: (tokenId: string, characterId: string) => boolean = () => true,
) {
  const versions = new Map<string, number>()
  let queue: Promise<void> = Promise.resolve()

  return (value: unknown): Promise<number> => {
    const snapshot = parseCharacterSnapshot(value)
    if (snapshot.status !== "current") return Promise.resolve(0)
    let applied = 0
    const task = queue.then(async () => {
      const state = store.getSnapshot()
      if (!state.ready || state.loading || state.actor?.role !== "GM") return
      const key = `${state.sceneKey}:${snapshot.characterId}`
      if (snapshot.version < (versions.get(key) ?? -Infinity)) return
      const imported = state.combatants.find(
        row =>
          isLssParticipant(row) &&
          sheetId(row) === snapshot.characterId &&
          lssTarget(row, state.items) === row.id,
      )
      if (imported && isApproved(imported.id, snapshot.characterId)) {
        const patch = snapshotPatch(imported, snapshot)
        if (patch) {
          await store.dispatch({ kind: "patch", id: imported.id, patch }, undefined, true)
          applied++
        }
      }
      for (const original of state.items) {
        const current = store.getSnapshot()
        if (
          current.sceneKey !== state.sceneKey ||
          !current.ready ||
          current.loading ||
          current.actor?.role !== "GM"
        )
          return
        const item = current.items.find(candidate => candidate.id === original.id)
        if (
          !item ||
          current.removedTokenIds?.includes(item.id) ||
          item.type !== "IMAGE" ||
          !["CHARACTER", "MOUNT"].includes(item.layer)
        )
          continue
        const combatant = current.combatants.find(row => row.tokenId === item.id)
        const profile = combatant
          ? tokenProfileFromCombatant(combatant)
          : current.tokenProfiles[item.id] ?? readTokenProfile(item)
        const patch = snapshotPatch(profile, snapshot)
        if (!patch || !isApproved(item.id, snapshot.characterId)) continue
        await store.dispatch(
          { kind: "token", tokenId: item.id, base: profile, patch },
          undefined,
          true,
        )
        applied++
      }
      versions.set(key, snapshot.version)
    })
    queue = task.catch(() => undefined)
    return task.then(() => applied)
  }
}
