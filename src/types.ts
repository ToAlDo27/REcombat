import type { Item } from "@owlbear-rodeo/sdk"

export const PREFIX = "com.toaldo27.recombat"
export const SOURCE_URL = "https://github.com/ToAlDo27/REcombat"
export interface Actor {
  id: string
  connectionId: string
  name: string
  role: "GM" | "PLAYER"
  color: string
}
export interface RollResult {
  natural: number
  total: number
  sides: number
  mode: "normal" | "advantage" | "disadvantage"
}
export interface LssLink {
  characterId: string
  url: string
  sync: boolean
  provider?: "character-api"
  /** A verified full room roster no longer contains this sheet. Keep its last values. */
  paused?: true
  /** The sheet's modifier is informational. LSS already includes it in roll.record.total. */
  initiativeBonus?: number
  /** Presence means the sheet has published this part of its snapshot. */
  statuses?: LssStatus[]
  exhaustion?: number
  snapshotVersion?: number
  /** Values the latest LSS snapshot cannot safely represent in REcombat. */
  unavailable?: ("hp" | "tempHp" | "ac")[]
}
export interface TemporaryAc {
  value: number
  duration: number
  remaining: number
}
export type ConditionId =
  | "blinded"
  | "charmed"
  | "deafened"
  | "exhaustion"
  | "frightened"
  | "grappled"
  | "incapacitated"
  | "invisible"
  | "paralyzed"
  | "petrified"
  | "poisoned"
  | "prone"
  | "restrained"
  | "stunned"
  | "unconscious"
  | "cursed"
export type ConditionTiming = "round" | "start" | "end"
export type LssConditionId = Exclude<ConditionId, "cursed" | "exhaustion">
export type LssStatus = { id: LssConditionId; locked?: true }
export interface ConditionEffect {
  id: string
  /** Only effects owned by this sheet participate in condition sync. */
  lssId?: string
  /** View-only marker for a finished timer that LSS still reports as active. */
  awaitingRemoval?: true
  condition: ConditionId
  source: string
  duration: number | null
  remaining: number | null
  timing: ConditionTiming
  /** Current exhaustion level, when this is an exhaustion effect. */
  level?: number
}
export type ConditionPatch = Partial<
  Pick<ConditionEffect, "source" | "duration" | "timing" | "level">
>
export type ConditionTarget = { id: string } | { tokenId: string; base: TokenProfile }
export interface ConditionEvent {
  id: string
  round: number
  name: string
  condition: ConditionId
  source: string
  action: "added" | "updated" | "removed" | "expired" | "restored"
  combatantId?: string
  tokenId?: string
}
export interface TokenProfile {
  /** Explicit REcombat owner assigned by the GM; null restores default ownership. */
  assignedOwnerId?: string | null
  /** GM's visibility override, independent of the current tracker layout. */
  statsHidden?: boolean
  name: string
  initiative: number | null
  bonus: number
  hp: number
  tempHp?: number
  maxHp: number
  ac: number
  temporaryAc?: TemporaryAc | null
  conditions?: ConditionEffect[]
  faction: "pc" | "npc"
  /** null/omitted follows the room setting. */
  rollMode?: RollResult["mode"] | null
  lss?: LssLink | null
}
export type TokenProfilePatch = Partial<TokenProfile>
export type TokenInitiative = "manual" | "roll" | "empty"
export interface Combatant extends TokenProfile {
  id: string
  /** Scene-only reservation. A local copy cannot be silently re-linked by import. */
  localLssId?: string
  initiativeSource?: "lss"
  tokenId?: string
  ownerId: string
  lastRoll?: RollResult
}
export interface Settings {
  /** Legacy journal compatibility. The current only mode is compact. */
  gmMode?: boolean
  diceSides: number
  reverse: boolean
  showHp: boolean
  showAc: boolean
  highlight: boolean
  sound: boolean
  playerEdit: "all" | "own"
  playersCanAdvance: boolean
  hideNpcStats: boolean
  rollMode: "normal" | "advantage" | "disadvantage"
  tokenInitiative: TokenInitiative
}
export interface Turn {
  active: boolean
  combatantId: string | null
  round: number
  eventId: string | null
}
export type EstimateField = "hp" | "ac"
export type CombatEstimate = Partial<Record<EstimateField, number>>

export interface CombatState {
  /** Shared player guesses, never character stats or token metadata. */
  estimates?: Record<string, CombatEstimate>
  combatants: Combatant[]
  removedTokenIds: string[]
  /** Derived from the current scene journal. Only manual import may restore these sheets. */
  removedLssIds: string[]
  tokenProfiles: Record<string, TokenProfile>
  settings: Settings
  turn: Turn
  opCount: number
  conditionEvents?: ConditionEvent[]
}
export type Command =
  | { kind: "add"; combatant: Combatant; initiative?: TokenInitiative; automatic?: true }
  | {
      kind: "lssState"
      id: string
      characterId: string
      mode: "pause" | "local" | "relink"
    }
  | {
      kind: "lssToken"
      id: string
      tokenId: string
      base: TokenProfile | null
      previousTokenId?: string
    }
  | { kind: "token"; tokenId: string; base: TokenProfile; patch: TokenProfilePatch }
  | { kind: "patch"; id: string; patch: Partial<Omit<Combatant, "id" | "tokenId">> }
  | { kind: "estimate"; id: string; field: EstimateField; value: number | null }
  | { kind: "damage"; ids: string[]; amount: number }
  | { kind: "hp"; id: string; delta: number }
  | { kind: "temporaryAcValue"; id: string; value: number }
  | { kind: "conditionAdd"; target: ConditionTarget; effect: ConditionEffect }
  | {
      kind: "conditionUpdate"
      target: ConditionTarget
      effectId: string
      patch: ConditionPatch
    }
  | { kind: "conditionRemove"; target: ConditionTarget; effectId: string }
  | { kind: "remove"; id: string }
  | { kind: "removeMany"; ids: string[] }
  | { kind: "roll"; id: string; result: RollResult }
  | { kind: "settings"; patch: Partial<Settings> }
  | {
      kind: "turn"
      combatantId: string | null
      round: number
      active: boolean
      expectedEventId: string | null
      direction?: 1 | -1
    }
  | { kind: "resetInitiative" }
export type Operation = Command & {
  schema: 1
  idempotencyId: string
  clock: number
  actorId: string
}
export interface Snapshot extends CombatState {
  ready: boolean
  loading: boolean
  pending: number
  error?: string
  actor: Actor | null
  items: Item[]
  party: Actor[]
  sceneKey: string
}
