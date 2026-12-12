import type { Combatant, TokenProfile } from "./types"
import type { LssRosterEntry } from "./lssCharacterApi"
import { normalizeLssLink } from "./lss"

export const lssParticipantId = (id: string) => `lss:${id.toLowerCase()}`

export function sheetId(profile?: Pick<TokenProfile, "lss">) {
  const link = profile?.lss
  return link?.provider === "character-api" && link.sync
    ? link.characterId.toLowerCase()
    : undefined
}

export function isLssParticipant(c: Combatant) {
  const id = sheetId(c)
  return !!id && c.id === lssParticipantId(id)
}

/** Unplaced characters need the same GM approval as map tokens. Never use a name as a key. */
export function lssTarget(c: Combatant, items?: readonly { id: string }[]) {
  if (
    isLssParticipant(c) &&
    (!c.tokenId || (items && !items.some(item => item.id === c.tokenId)))
  )
    return c.id
  return c.tokenId
}

export function newLssParticipant(entry: LssRosterEntry, ownerId: string): Combatant {
  const lss = normalizeLssLink({
    characterId: entry.characterId,
    provider: "character-api",
    sync: true,
    unavailable: ["hp", "tempHp", "ac"],
  })
  if (!lss || !/^[a-f\d]{24}$/iu.test(entry.characterId))
    throw new Error("Проверьте персонажа в комнате LSS.")
  return {
    id: lssParticipantId(entry.characterId),
    name: entry.name,
    ownerId,
    faction: "pc",
    initiative: null,
    bonus: 0,
    // Hidden until the first confirmed snapshot. An absent value must never look like real HP.
    hp: 0,
    maxHp: 1,
    ac: 0,
    lss,
  }
}
