import { requestLssAction } from "./lssCommandGateway"
import {
  conditionAction,
  conditionConfirmed,
  lockedCondition,
  publishesCondition,
} from "./lssConditions"
import { lssTarget, sheetId } from "./lssParticipants"
import type { CombatStore } from "./store"
import type {
  ConditionEffect,
  ConditionId,
  ConditionTarget,
  Snapshot,
  TokenProfile,
} from "./types"

export function conditionProfile(
  state: Snapshot,
  target: ConditionTarget,
): TokenProfile | undefined {
  if ("id" in target) return state.combatants.find(row => row.id === target.id)
  return (
    state.combatants.find(row => row.tokenId === target.tokenId) ??
    state.tokenProfiles[target.tokenId] ??
    target.base
  )
}

export function checkSheetCondition(profile: TokenProfile, id: ConditionId) {
  if (profile.lss?.paused) throw new Error("Синхронизация состояний с LSS на паузе.")
  if (!publishesCondition(profile.lss, id))
    throw new Error("Дождитесь актуальных состояний из листа LSS.")
  if (lockedCondition(profile.lss, id))
    throw new Error("Состояние зависит от другого состояния в листе LSS.")
}

/** Source names and timers belong to this scene. The sheet has one flag per
 * condition, so only the first source and the last removal need a request. */
export async function writeSheetCondition(
  store: CombatStore,
  target: ConditionTarget,
  owner: string,
  id: ConditionId,
  active: boolean,
  level?: number,
) {
  const state = store.getSnapshot()
  const profile = conditionProfile(state, target)
  if (!profile || sheetId(profile) !== owner)
    throw new Error("Привязка персонажа изменилась.")
  checkSheetCondition(profile, id)
  const tokenId = "tokenId" in target ? target.tokenId : target.id
  if (state.removedTokenIds.includes(tokenId))
    throw new Error("Сначала верните персонажа в бой.")
  await requestLssAction(store, tokenId, conditionAction(id, active, level), owner)
  if (
    store.getSnapshot().sceneKey !== state.sceneKey ||
    sheetId(conditionProfile(store.getSnapshot(), target)) !== owner
  )
    throw new Error("Привязка изменилась. Проверьте состояние в листе.")
}

/** A GM's command reply and Owlbear's scene update can arrive in either order. */
export function waitForEffect(
  store: CombatStore,
  target: ConditionTarget,
  owner: string,
  id: ConditionId,
) {
  const scene = store.getSnapshot().sceneKey
  return new Promise<ConditionEffect>((resolve, reject) => {
    const stop = store.subscribe(check)
    const timer = window.setTimeout(fail, 4000)
    function fail() {
      stop()
      window.clearTimeout(timer)
      reject(new Error("LSS принял состояние. Проверьте срок и источник в REcombat."))
    }
    function check() {
      const state = store.getSnapshot()
      const profile = conditionProfile(state, target)
      if (state.sceneKey !== scene || sheetId(profile) !== owner) return fail()
      const effect = profile?.conditions?.find(
        e => e.lssId === owner && e.condition === id && !e.awaitingRemoval,
      )
      if (!effect) return
      stop()
      window.clearTimeout(timer)
      resolve(effect)
    }
    check()
  })
}

/** Only the client that committed this turn sends timer transitions. Loading,
 * replaying or receiving a journal entry must never cause an outbound write. */
export async function syncTurnConditions(
  store: CombatStore,
  before: Snapshot,
  after: Snapshot,
) {
  const changes = after.conditionEvents?.filter(
    event =>
      event.id.startsWith(after.turn.eventId + "/") &&
      (event.action === "expired" || event.action === "restored"),
  )
  if (!changes?.length) return
  const tasks = new Map<string, Promise<void>>()
  for (const event of changes) {
    const id = event.condition
    const row = after.combatants.find(c => c.id === event.combatantId)
    const tokenId = row ? lssTarget(row, after.items) : event.tokenId
    if (!tokenId || after.removedTokenIds.includes(tokenId)) continue
    if (!row && (event.combatantId || !after.items.some(item => item.id === tokenId)))
      continue
    const profile = row ?? after.tokenProfiles[tokenId]
    const old = row
      ? before.combatants.find(c => c.id === row.id)
      : before.tokenProfiles[tokenId]
    const owner = sheetId(profile)
    if (
      !owner ||
      !old ||
      !profile?.lss ||
      sheetId(old) !== owner ||
      profile.lss.paused ||
      lockedCondition(profile.lss, id) ||
      !publishesCondition(profile.lss, id)
    )
      continue
    const live = (e: ConditionEffect) =>
      e.condition === id && e.lssId === owner && !e.awaitingRemoval
    const previous = old.conditions?.find(live)
    const current = profile.conditions?.find(live)
    if (!!previous === !!current || !!current !== (event.action === "restored")) continue
    const action = conditionAction(id, !!current, current?.level)
    const key = owner + "/" + id
    if (tasks.has(key) || conditionConfirmed(profile.lss, action)) continue
    tasks.set(key, requestLssAction(store, tokenId, action, owner))
  }
  const results = await Promise.allSettled(tasks.values())
  if (results.some(result => result.status === "rejected"))
    throw new Error(
      "Ход сохранён. LSS не подтвердил изменение состояния. Проверьте лист и срок действия.",
    )
}
