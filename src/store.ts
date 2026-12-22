import { sameData } from "./sameData"
import { canChangeHealth, canRollInitiative, statsHidden } from "./visibility"
import OBR, { type Item, type Metadata, type Player } from "@owlbear-rodeo/sdk"
import {
  canControl,
  canEdit,
  emptyState,
  normalizeOperation,
  orderedCombatants,
  reduceOperations,
} from "./model"
import { rollInitiative } from "./random"
import { requestLssAction } from "./lssCommandGateway"
import {
  AUTO_UNCONSCIOUS_ID,
  normalizeCondition,
  normalizeConditionPatch,
} from "./conditions"
import { publishesCondition } from "./lssConditions"
import {
  checkSheetCondition,
  conditionProfile,
  syncTurnConditions,
  waitForEffect,
  writeSheetCondition,
} from "./lssConditionActions"
import { approvedMapLinks, approveLssBinding, isLssBindingApproved } from "./lssBindings"
import { parseLssRoster, type LssRosterEntry } from "./lssCharacterApi"
import {
  isLssParticipant,
  lssParticipantId,
  lssTarget,
  newLssParticipant,
  sheetId,
} from "./lssParticipants"
import type { LssRequestedAction } from "./lssProtocol"
import {
  normalizeTokenPatch,
  normalizeTokenProfile,
  readTokenProfile,
  TOKEN_CONDITIONS_KEY,
  TOKEN_DATA_KEY,
  tokenConditionMetadata,
  tokenMetadata,
} from "./tokenData"
import {
  PREFIX,
  type Actor,
  type Combatant,
  type ConditionEffect,
  type ConditionPatch,
  type ConditionTarget,
  type Command,
  type Operation,
  type RollResult,
  type Settings,
  type Snapshot,
  type TokenInitiative,
  type TokenProfilePatch,
} from "./types"

const pausedMessage =
  "Синхронизация на паузе. Дождитесь листа LSS или попросите ведущего сделать персонажа локальным."

/** Deliberately small surface: tests can run several real stores over one scene. */
export interface CombatSDK {
  isAvailable: boolean
  isReady: boolean
  onReady(callback: () => void): void
  room: { id: string }
  player: {
    getId(): Promise<string>
    getConnectionId(): Promise<string>
    getName(): Promise<string>
    getRole(): Promise<"GM" | "PLAYER">
    getColor(): Promise<string>
    onChange(callback: (player: Player) => void): () => void
  }
  party: {
    getPlayers(): Promise<Player[]>
    onChange(callback: (players: Player[]) => void): () => void
  }
  scene: {
    isReady(): Promise<boolean>
    onReadyChange(callback: (ready: boolean) => void): () => void
    getMetadata(): Promise<Metadata>
    setMetadata(update: Metadata): Promise<void>
    onMetadataChange(callback: (metadata: Metadata) => void): () => void
    items: {
      getItems(): Promise<Item[]>
      updateItems?(ids: string[], update: (draft: Item[]) => void): Promise<void>
      onChange(callback: (items: Item[]) => void): () => void
    }
  }
}

interface StoreOptions {
  uuid?: () => string
  roll?: (bonus: number, settings: Settings) => RollResult
}

const operationPrefix = `${PREFIX}/op/`
const gmVisibilityMessage = "Только мастер может менять видимость ХП и КЗ."
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Не удалось сохранить изменения в сцене."
const asActor = ({ id, connectionId, name, role, color }: Player): Actor => ({
  id,
  connectionId,
  name,
  role,
  color,
})

export class CombatStore {
  private snapshot: Snapshot = {
    ...emptyState(),
    ready: false,
    loading: false,
    pending: 0,
    actor: null,
    items: [],
    party: [],
    sceneKey: "",
  }
  private listeners = new Set<() => void>()
  private operations = new Map<string, Operation>()
  private pending = new Map<string, Operation>()
  private clock = 0
  private references = 0
  private session = 0
  private sceneEpoch = 0
  private sceneReady = false
  private sceneUnsubscribers: (() => void)[] = []
  private unsubscribers: (() => void)[] = []
  private uuid: () => string
  private makeRoll: (bonus: number, settings: Settings) => RollResult
  private tokenSyncing = false
  private tokenSyncRequested = false

  constructor(
    private sdk: CombatSDK = OBR,
    options: StoreOptions = {},
  ) {
    this.uuid = options.uuid ?? (() => crypto.randomUUID())
    this.makeRoll = options.roll ?? rollInitiative
  }

  getSnapshot = (): Snapshot => this.snapshot

  clearError = (): void => {
    this.publish({ error: undefined })
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private publish(patch: Partial<Snapshot> = {}): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }

  private replay(patch: Partial<Snapshot> = {}): void {
    const all = new Map(this.operations)
    for (const [id, op] of this.pending) all.set(id, op)
    this.publish({
      ...reduceOperations(all.values()),
      pending: this.pending.size,
      ...patch,
    })
  }

  /** No data is written on startup, so opening/reopening cannot reset a scene. */
  start = (): (() => void) => {
    this.references++
    let released = false
    if (this.references === 1) {
      const session = ++this.session
      if (this.sdk.isAvailable) {
        this.publish({ loading: true, error: undefined })
        const ready = () => {
          if (this.session === session && this.references) this.connect(session)
        }
        if (this.sdk.isReady) ready()
        else this.sdk.onReady(ready)
      }
    }
    return () => {
      if (released) return
      released = true
      if (--this.references) return
      this.session++
      this.clearScene()
      this.unsubscribers.splice(0).forEach(unsubscribe => unsubscribe())
      this.publish({ loading: false, actor: null, party: [] })
    }
  }

  private connect(session: number): void {
    let actorRevision = 0
    let partyRevision = 0
    let readyRevision = 0
    const current = () => this.session === session && this.references > 0
    this.unsubscribers.push(
      this.sdk.player.onChange(player => {
        actorRevision++
        if (current()) this.publish({ actor: asActor(player) })
      }),
      this.sdk.party.onChange(players => {
        partyRevision++
        if (current()) this.publish({ party: players.map(asActor) })
      }),
      this.sdk.scene.onReadyChange(ready => {
        readyRevision++
        if (current()) this.setSceneReady(ready, session)
      }),
    )
    const actorRead = actorRevision
    void Promise.all([
      this.sdk.player.getId(),
      this.sdk.player.getConnectionId(),
      this.sdk.player.getName(),
      this.sdk.player.getRole(),
      this.sdk.player.getColor(),
    ])
      .then(([id, connectionId, name, role, color]) => {
        if (current() && actorRevision === actorRead)
          this.publish({ actor: { id, connectionId, name, role, color } })
      })
      .catch(error => {
        if (current()) this.publish({ error: errorText(error) })
      })
    const partyRead = partyRevision
    void this.sdk.party
      .getPlayers()
      .then(players => {
        if (current() && partyRevision === partyRead)
          this.publish({ party: players.map(asActor) })
      })
      .catch(error => {
        if (current()) this.publish({ error: errorText(error) })
      })
    const readyRead = readyRevision
    void this.sdk.scene
      .isReady()
      .then(ready => {
        if (current() && readyRevision === readyRead) this.setSceneReady(ready, session)
      })
      .catch(error => {
        if (current()) this.publish({ loading: false, error: errorText(error) })
      })
  }

  private clearScene(): void {
    this.sceneEpoch++
    this.sceneReady = false
    this.sceneUnsubscribers.splice(0).forEach(unsubscribe => unsubscribe())
    this.operations.clear()
    this.pending.clear()
    this.clock = 0
    this.publish({ ...emptyState(), ready: false, pending: 0, items: [], sceneKey: "" })
  }

  private setSceneReady(ready: boolean, session: number): void {
    if (!ready) {
      this.clearScene()
      this.publish({ loading: false })
      return
    }
    if (this.sceneReady) return
    this.clearScene()
    this.sceneReady = true
    const epoch = this.sceneEpoch
    const current = () =>
      this.session === session && this.sceneEpoch === epoch && this.sceneReady
    let itemRevision = 0
    this.publish({
      loading: true,
      error: undefined,
      sceneKey: `${this.sdk.room.id}/${session}/${epoch}`,
    })
    const ingest = (metadata: Metadata) => {
      if (!current()) return
      // Scene events and the initial read can arrive in either order. Journal entries
      // are immutable, so taking their union never reverts a newer registration.
      for (const [key, value] of Object.entries(metadata)) {
        if (!key.startsWith(operationPrefix)) continue
        const op = normalizeOperation(value)
        if (!op || key !== operationPrefix + op.idempotencyId) continue
        this.operations.set(op.idempotencyId, op)
        this.clock = Math.max(this.clock, op.clock)
      }
      this.replay()
      this.queueTokenSync()
    }
    this.sceneUnsubscribers.push(
      this.sdk.scene.onMetadataChange(ingest),
      this.sdk.scene.items.onChange(items => {
        itemRevision++
        if (current()) {
          this.publish({ items })
          this.queueTokenSync()
        }
      }),
    )
    const itemRead = itemRevision
    const metadata = this.sdk.scene.getMetadata().then(value => {
      if (current()) ingest(value)
    })
    const items = this.sdk.scene.items.getItems().then(value => {
      if (current() && itemRevision === itemRead) this.publish({ items: value })
    })
    void Promise.all([metadata, items])
      .then(() => {
        if (current()) {
          this.publish({ ready: true, loading: false })
          this.queueTokenSync()
        }
      })
      .catch(error => {
        if (current())
          this.publish({ ready: false, loading: false, error: errorText(error) })
      })
  }

  private requireActor(): Actor {
    if (!this.snapshot.ready || !this.sceneReady)
      throw new Error("Сначала откройте сцену и дождитесь синхронизации.")
    if (!this.snapshot.actor)
      throw new Error(
        "Не удалось определить игрока. Попробуйте открыть расширение заново.",
      )
    return this.snapshot.actor
  }

  private authorizeTokenRegistration(tokenId: string, actor: Actor): void {
    const state = this.snapshot
    const item = state.items.find(item => item.id === tokenId)
    if (item && (item.type !== "IMAGE" || !["CHARACTER", "MOUNT"].includes(item.layer)))
      throw new Error("Выберите токен персонажа в текущей сцене.")
    if (actor.role !== "GM" && item && !item.visible) throw new Error("Токен недоступен.")
    if (
      actor.role !== "GM" &&
      item &&
      statsHidden(
        state,
        state.tokenProfiles[tokenId] ?? readTokenProfile(item, "pc"),
        item,
      )
    )
      throw new Error("ХП и КЗ скрыты мастером")
    if (actor.role !== "GM" && state.settings.playerEdit === "own") {
      if (!item) throw new Error("Выберите токен персонажа в текущей сцене.")
      if (item.createdUserId !== actor.id)
        throw new Error("Добавлять можно только свои токены.")
    }
  }

  private authorize(command: Command, actor: Actor): void {
    const state = this.snapshot
    if (
      (command.kind === "conditionUpdate" || command.kind === "conditionRemove") &&
      command.effectId === AUTO_UNCONSCIOUS_ID
    )
      throw new Error("Это состояние снимается автоматически при восстановлении ХП.")
    if (actor.role === "PLAYER" && command.kind === "roll") {
      const row = state.combatants.find(c => c.id === command.id)
      if (!row || !canRollInitiative(state, row))
        throw new Error("Бросать инициативу можно только своим персонажам.")
      return
    }
    if (
      actor.role === "PLAYER" &&
      (command.kind === "conditionAdd" ||
        command.kind === "conditionRemove" ||
        command.kind === "conditionUpdate")
    ) {
      const target = command.target
      const row = state.combatants.find(c =>
        "tokenId" in target ? c.tokenId === target.tokenId : c.id === target.id,
      )
      if (!row || !canChangeHealth(state, row))
        throw new Error("Выберите видимого участника боя.")
      return
    }
    if (command.kind === "estimate") {
      const row = state.combatants.find(c => c.id === command.id)
      if (
        actor.role !== "PLAYER" ||
        !row ||
        !statsHidden(state, row) ||
        !canChangeHealth(state, row)
      )
        throw new Error("Оценивать можно только скрытые показатели видимого участника.")
      return
    }
    if (
      actor.role !== "GM" &&
      (command.kind === "remove" || command.kind === "removeMany")
    )
      throw new Error("Убрать участников из боя может только мастер.")
    if (command.kind === "settings" && command.patch.gmMode === false)
      throw new Error("Доступен только компактный бой.")
    if (actor.role !== "GM" && (command.kind === "damage" || command.kind === "hp")) {
      const ids = command.kind === "damage" ? command.ids : [command.id]
      if (
        !ids.length ||
        ids.some(id => {
          const c = state.combatants.find(row => row.id === id)
          return !c || !canChangeHealth(state, c)
        })
      )
        throw new Error("Выберите доступных участников боя.")
      return
    }
    if (actor.role !== "GM") {
      if (state.settings.gmMode) throw new Error("Боем управляет только мастер.")
      if (
        ((command.kind === "patch" || command.kind === "token") &&
          (command.patch.assignedOwnerId !== undefined ||
            command.patch.statsHidden !== undefined ||
            (state.settings.hideNpcStats && command.patch.faction !== undefined))) ||
        (command.kind === "patch" && command.patch.ownerId !== undefined)
      )
        throw new Error(gmVisibilityMessage)
      // Registration and initial token writes carry whole profiles. Only copy
      // the GM's existing visibility, never accept a new override from a player.
      if (command.kind === "add" || command.kind === "token") {
        const tokenId =
          command.kind === "add" ? command.combatant.tokenId : command.tokenId
        const item = tokenId ? state.items.find(i => i.id === tokenId) : undefined
        const saved = tokenId
          ? state.tokenProfiles[tokenId] ?? (item && readTokenProfile(item, "pc"))
          : undefined
        const supplied = command.kind === "add" ? command.combatant : command.base
        if (
          supplied.assignedOwnerId !== saved?.assignedOwnerId ||
          supplied.statsHidden !== saved?.statsHidden ||
          (state.settings.hideNpcStats && saved && saved.faction !== supplied.faction)
        )
          throw new Error(gmVisibilityMessage)
        if (saved && statsHidden(state, saved, item))
          throw new Error("ХП и КЗ скрыты мастером")
      }
    }
    if (command.kind === "lssState") {
      if (actor.role !== "GM") throw new Error("Привязку может менять только ведущий.")
      const row = state.combatants.find(c => c.id === command.id)
      if (
        !row ||
        (command.mode === "relink"
          ? row.localLssId !== command.characterId || !!row.lss
          : sheetId(row) !== command.characterId ||
            (command.mode === "local" && !row.lss?.paused))
      )
        throw new Error("Состояние листа изменилось. Проверьте карточку персонажа.")
      return
    }
    if (command.kind === "lssToken") {
      if (actor.role !== "GM") throw new Error("Привязку может менять только ведущий.")
      const row = state.combatants.find(c => c.id === command.id)
      if (!row || !isLssParticipant(row) || row.tokenId !== command.previousTokenId)
        throw new Error("Привязка изменилась. Выберите персонажа заново.")
      if (command.base) {
        const item = state.items.find(candidate => candidate.id === command.tokenId)
        if (
          !item ||
          item.type !== "IMAGE" ||
          !["CHARACTER", "MOUNT"].includes(item.layer)
        )
          throw new Error("Токен недоступен в текущей сцене.")
        if (row.tokenId && state.items.some(candidate => candidate.id === row.tokenId))
          throw new Error("Персонаж уже привязан к другому токену. Сначала отвяжите его.")
        const current = state.tokenProfiles[item.id] ?? readTokenProfile(item)
        if (current.lss && sheetId(current) !== sheetId(row))
          throw new Error("Токен уже привязан. Сначала отвяжите прежнего персонажа.")
      }
      return
    }
    if (
      actor.role !== "GM" &&
      (command.kind === "token" || command.kind === "patch") &&
      Object.prototype.hasOwnProperty.call(command.patch, "lss")
    )
      throw new Error("Привязку персонажа LSS может менять только ведущий.")
    if (
      command.kind === "conditionAdd" ||
      command.kind === "conditionUpdate" ||
      command.kind === "conditionRemove"
    ) {
      const target = command.target
      if ("tokenId" in target) {
        this.authorize(
          { kind: "token", tokenId: target.tokenId, base: target.base, patch: {} },
          actor,
        )
      } else {
        this.authorize({ kind: "patch", id: target.id, patch: {} }, actor)
      }
      return
    }
    if (
      (command.kind === "token" || command.kind === "patch") &&
      command.patch.ac !== undefined &&
      (!Number.isInteger(command.patch.ac) ||
        command.patch.ac < 0 ||
        command.patch.ac > 40)
    )
      throw new Error("Введите целое КЗ от 0 до 40.")
    if (command.kind === "settings" || command.kind === "resetInitiative") {
      if (actor.role !== "GM") throw new Error("Это действие доступно ведущему.")
    } else if (command.kind === "turn") {
      if (!canControl(actor, state.settings))
        throw new Error("Переключать ход может ведущий.")
    } else if (command.kind === "token") {
      const item = state.items.find(item => item.id === command.tokenId)
      if (!item || item.type !== "IMAGE" || !["CHARACTER", "MOUNT"].includes(item.layer))
        throw new Error("Выберите токен персонажа в текущей сцене.")
      if (actor.role !== "GM" && !item.visible) throw new Error("Токен недоступен.")
      const combatant = state.combatants.find(c => c.tokenId === command.tokenId)
      if (combatant && !canEdit(combatant, actor, state.settings))
        throw new Error("Редактировать можно только своих участников.")
      if (
        !combatant &&
        actor.role !== "GM" &&
        state.settings.playerEdit === "own" &&
        item.createdUserId !== actor.id
      )
        throw new Error("Редактировать можно только свои токены.")
    } else if (command.kind === "damage" || command.kind === "removeMany") {
      for (const id of command.ids) {
        const c = state.combatants.find(row => row.id === id)
        if (
          !c ||
          !canEdit(c, actor, state.settings) ||
          (actor.role !== "GM" &&
            ((c.tokenId &&
              lssTarget(c, state.items) !== c.id &&
              !state.items.some(item => item.id === c.tokenId && item.visible)) ||
              statsHidden(state, c)))
        )
          throw new Error(
            command.kind === "removeMany"
              ? "Состав боя или права изменились. Проверьте выбранных участников."
              : "Выберите участников с доступными ХП.",
          )
      }
    } else if (command.kind !== "add") {
      const combatant = state.combatants.find(c => c.id === command.id)
      if (!combatant) throw new Error("Участник уже удалён из боя.")
      if (statsHidden(state, combatant)) throw new Error("ХП и КЗ скрыты мастером")
      if (!canEdit(combatant, actor, state.settings))
        throw new Error("Редактировать можно только своих участников.")
    } else {
      if (isLssParticipant(command.combatant) && actor.role !== "GM")
        throw new Error("Импортировать персонажей LSS может только ведущий.")
      if (actor.role !== "GM" && command.combatant.ownerId !== actor.id)
        throw new Error("Нового участника нужно зарегистрировать на себя.")
      if (command.combatant.tokenId)
        this.authorizeTokenRegistration(command.combatant.tokenId, actor)
    }
  }

  private async routeLssCommand(command: Command): Promise<boolean> {
    const linked = (c: Combatant | undefined) => !!c && !!lssTarget(c) && !!sheetId(c)
    if (command.kind === "damage") {
      const selected = command.ids.map(id =>
        this.snapshot.combatants.find(row => row.id === id),
      )
      const remote = selected.filter(linked) as Combatant[]
      if (!remote.length) return false
      if (remote.some(row => row.lss?.paused)) throw new Error(pausedMessage)
      if (remote.some(row => row.lss?.unavailable?.includes("hp")))
        throw new Error("ХП персонажа LSS недоступны. Проверьте данные в листе.")
      if (!Number.isSafeInteger(command.amount) || command.amount <= 0)
        throw new Error("Урон LSS должен быть положительным целым числом.")
      const unique = [
        ...new Map(remote.map(row => [row.lss!.characterId.toLowerCase(), row])).values(),
      ]
      const outcomes = await Promise.allSettled(
        unique.map(row =>
          requestLssAction(this, lssTarget(row, this.snapshot.items)!, {
            type: "health.damage",
            amount: command.amount,
          }),
        ),
      )
      const local = selected.filter(row => row && !linked(row)).map(row => row!.id)
      if (local.length) await this.dispatch({ ...command, ids: local })
      const failed = outcomes.filter(result => result.status === "rejected")
      if (failed.length) {
        if (unique.length === 1 && !local.length)
          throw (failed[0] as PromiseRejectedResult).reason
        throw new Error(
          `Урон применён не ко всем целям. Проверьте листы LSS (${failed.length} ошибок).`,
        )
      }
      return true
    }
    if (command.kind === "hp") {
      const c = this.snapshot.combatants.find(row => row.id === command.id)
      if (!linked(c)) return false
      if (c?.lss?.paused) throw new Error(pausedMessage)
      if (c?.lss?.unavailable?.includes("hp"))
        throw new Error("ХП персонажа LSS недоступны. Проверьте данные в листе.")
      if (!Number.isSafeInteger(command.delta) || !command.delta)
        throw new Error("Изменение ХП LSS должно быть целым числом.")
      await requestLssAction(this, lssTarget(c!, this.snapshot.items)!, {
        type: command.delta < 0 ? "health.damage" : "health.heal",
        amount: Math.abs(command.delta),
      })
      return true
    }
    if (command.kind !== "patch" && command.kind !== "token") return false
    const c =
      command.kind === "patch"
        ? this.snapshot.combatants.find(row => row.id === command.id)
        : this.snapshot.combatants.find(row => row.tokenId === command.tokenId)
    const item =
      command.kind === "token"
        ? this.snapshot.items.find(row => row.id === command.tokenId)
        : undefined
    const profile =
      c ?? (item && (this.snapshot.tokenProfiles[item.id] ?? readTokenProfile(item)))
    if (
      !profile?.lss?.sync ||
      profile.lss.provider !== "character-api" ||
      command.patch.lss !== undefined
    )
      return false
    const tokenId =
      command.kind === "token" ? command.tokenId : c && lssTarget(c, this.snapshot.items)
    if (!tokenId) return false
    const patch = { ...command.patch }
    if (profile.lss.paused) throw new Error(pausedMessage)
    if (patch.hp !== undefined && profile.lss.unavailable?.includes("hp"))
      throw new Error("ХП персонажа LSS недоступны. Проверьте данные в листе.")
    if (patch.maxHp !== undefined || patch.ac !== undefined)
      throw new Error("Максимум ХП и основное КЗ связанного персонажа изменяются в LSS.")
    const actions: LssRequestedAction[] = []
    if (patch.hp !== undefined)
      throw new Error("Измените ХП через урон или лечение либо откройте лист LSS.")
    if (patch.tempHp !== undefined)
      actions.push({ type: "hp.temp.set", amount: patch.tempHp })
    if (!actions.length) return false
    delete patch.hp
    delete patch.tempHp
    for (const action of actions) await requestLssAction(this, tokenId, action)
    if (Object.keys(patch).length) {
      if (command.kind === "token") await this.dispatch({ ...command, patch })
      else await this.dispatch({ ...command, patch })
    }
    return true
  }

  private needsLssRouting(command: Command): boolean {
    const managed = (profile?: { lss?: { sync: boolean; provider?: string } | null }) =>
      !!profile?.lss?.sync && profile.lss.provider === "character-api"
    if (command.kind === "damage")
      return command.ids.some(id =>
        managed(this.snapshot.combatants.find(row => row.id === id)),
      )
    if (command.kind === "hp")
      return managed(this.snapshot.combatants.find(row => row.id === command.id))
    if (command.kind !== "patch" && command.kind !== "token") return false
    if (
      command.patch.lss !== undefined ||
      !["hp", "maxHp", "tempHp", "ac"].some(field =>
        Object.prototype.hasOwnProperty.call(command.patch, field),
      )
    )
      return false
    if (command.kind === "patch")
      return managed(this.snapshot.combatants.find(row => row.id === command.id))
    const combatant = this.snapshot.combatants.find(
      row => row.tokenId === command.tokenId,
    )
    const item = this.snapshot.items.find(row => row.id === command.tokenId)
    return managed(
      combatant ??
        this.snapshot.tokenProfiles[command.tokenId] ??
        (item && readTokenProfile(item)),
    )
  }

  dispatch = async (
    command: Command,
    idempotencyId?: string,
    fromLss = false,
  ): Promise<void> => {
    const epoch = this.sceneEpoch
    try {
      const actor = this.requireActor()
      if (
        idempotencyId &&
        (this.operations.has(idempotencyId) || this.pending.has(idempotencyId))
      )
        return
      this.authorize(command, actor)
      if (
        !fromLss &&
        this.needsLssRouting(command) &&
        (await this.routeLssCommand(command))
      )
        return
      const op = normalizeOperation({
        ...command,
        schema: 1,
        idempotencyId: idempotencyId ?? this.uuid(),
        clock: ++this.clock,
        actorId: actor.id,
      })
      if (!op)
        throw new Error(
          "Проверьте значения: имя, ХП, КЗ и инициатива должны быть корректными.",
        )
      const previous = this.snapshot
      this.pending.set(op.idempotencyId, op)
      this.replay({ error: undefined })
      try {
        // Only our new, unique top-level key is sent. Never replace the roster or
        // read/write a shared object: other clients may be saving simultaneously.
        if (this.sceneEpoch !== epoch)
          throw new Error("Сцена изменилась; повторите действие в новой сцене.")
        await this.sdk.scene.setMetadata({ [operationPrefix + op.idempotencyId]: op })
        if (this.sceneEpoch !== epoch) return
        this.operations.set(op.idempotencyId, op)
        this.pending.delete(op.idempotencyId)
        this.replay()
        this.queueTokenSync()
      } catch (error) {
        if (this.sceneEpoch === epoch) {
          this.pending.delete(op.idempotencyId)
          this.replay({ error: errorText(error) })
        }
        throw error
      }
      if (
        op.kind === "turn" &&
        op.active &&
        this.snapshot.turn.eventId === op.idempotencyId &&
        previous.turn.eventId === op.expectedEventId
      )
        await syncTurnConditions(this, previous, this.snapshot)
    } catch (error) {
      if (this.sceneEpoch === epoch) this.publish({ error: errorText(error) })
      throw error
    }
  }

  /** The journal is authoritative. Item metadata is a portable, repairable mirror. */
  private queueTokenSync(): void {
    if (!this.snapshot.ready || !this.sdk.scene.items.updateItems) return
    this.tokenSyncRequested = true
    if (this.tokenSyncing) return
    this.tokenSyncing = true
    const epoch = this.sceneEpoch
    const synchronize = async () => {
      while (this.tokenSyncRequested && epoch === this.sceneEpoch && this.sceneReady) {
        this.tokenSyncRequested = false
        // Never put an optimistic/failed operation onto a token.
        const profiles = reduceOperations(this.operations.values()).tokenProfiles
        const ids = this.snapshot.items
          .filter(
            item =>
              profiles[item.id] &&
              (!sameData(
                item.metadata?.[TOKEN_DATA_KEY],
                tokenMetadata(profiles[item.id]),
              ) ||
                ((profiles[item.id].conditions !== undefined ||
                  item.metadata?.[TOKEN_CONDITIONS_KEY] !== undefined) &&
                  !sameData(
                    item.metadata?.[TOKEN_CONDITIONS_KEY],
                    tokenConditionMetadata(profiles[item.id]),
                  ))),
          )
          .map(item => item.id)
        if (!ids.length) continue
        await this.sdk.scene.items.updateItems!(ids, drafts => {
          for (const item of drafts) {
            const profile = profiles[item.id]
            if (profile) {
              const metadata: Metadata = {
                ...item.metadata,
                [TOKEN_DATA_KEY]: tokenMetadata(profile),
              }
              if (
                profile.conditions !== undefined ||
                item.metadata?.[TOKEN_CONDITIONS_KEY] !== undefined
              )
                metadata[TOKEN_CONDITIONS_KEY] = tokenConditionMetadata(profile)
              item.metadata = metadata
            }
          }
        })
      }
    }
    void synchronize()
      .catch(error => {
        if (epoch === this.sceneEpoch) {
          this.tokenSyncRequested = false
          this.publish({
            error: `Данные сохранены в сцене, но карточку токена обновить не удалось: ${errorText(
              error,
            )}`,
          })
        }
      })
      .finally(() => {
        this.tokenSyncing = false
        if (this.tokenSyncRequested) this.queueTokenSync()
      })
  }

  /** The GM's background only imports new sheets from the authenticated stream.
   * Restoring a removed row or approving an existing link requires a manual action. */
  importLssCharacters = async (
    entries: LssRosterEntry[],
    automatic?: { active: () => boolean },
  ): Promise<number> => {
    const actor = this.requireActor()
    if (actor.role !== "GM")
      throw new Error("Импортировать персонажей может только ведущий.")
    const characters = parseLssRoster({ characters: entries })
    if (!characters) throw new Error("Не удалось прочитать состав комнаты LSS.")
    const epoch = this.sceneEpoch
    let added = 0
    for (const entry of characters) {
      if (automatic && !automatic.active()) break
      if (
        this.sceneEpoch !== epoch ||
        this.snapshot.actor?.id !== actor.id ||
        this.snapshot.actor.role !== "GM"
      )
        throw new Error("Комната или сцена изменилась.")
      const id = entry.characterId
      if (this.snapshot.combatants.some(row => row.localLssId === id)) continue
      const existing = this.snapshot.combatants.find(c => sheetId(c) === id)
      if (automatic && (existing || this.snapshot.removedLssIds.includes(id))) continue
      const participant = existing ?? newLssParticipant(entry, actor.id)
      if (!isLssParticipant(participant)) continue
      if (!isLssBindingApproved(this.sdk.room.id, actor.id, participant.id, id))
        await approveLssBinding(this.sdk.room.id, actor.id, participant.id, id)
      if (this.sceneEpoch !== epoch)
        throw new Error("Сцена изменилась. Повторите импорт.")
      if (automatic && !automatic.active()) break
      if (
        existing ||
        this.snapshot.combatants.some(
          row => sheetId(row) === id || row.localLssId === id,
        ) ||
        (automatic && this.snapshot.removedLssIds.includes(id))
      )
        continue
      // Respect an explicitly configured map token even if it has not entered combat yet.
      const matches = approvedMapLinks(this.snapshot, this.sdk.room.id, actor.id).get(id)
      await this.dispatch({
        kind: "add",
        combatant: participant,
        ...(automatic ? { automatic: true as const } : {}),
      })
      if (this.sceneEpoch !== epoch)
        throw new Error("Сцена изменилась. Повторите импорт.")
      if (
        matches?.length === 1 &&
        (!automatic || automatic.active()) &&
        this.snapshot.combatants.some(row => row.id === participant.id)
      )
        await this.bindLssToken(matches[0], entry)
      added++
    }
    return added
  }

  /** Keep the existing row, map token and active turn. Only an explicit GM action
   * can restore a local copy to sheet control. */
  changeLssLink = async (id: string, characterId: string, mode: "local" | "relink") => {
    const actor = this.requireActor()
    const command: Command = { kind: "lssState", id, characterId, mode }
    this.authorize(command, actor)
    const epoch = this.sceneEpoch
    const row = this.snapshot.combatants.find(c => c.id === id)!
    const targets = [
      row.tokenId,
      row.id === lssParticipantId(characterId) ? row.id : undefined,
    ].filter((target): target is string => !!target)
    const valid = () =>
      this.sceneEpoch === epoch &&
      this.snapshot.actor?.id === actor.id &&
      this.snapshot.actor.role === "GM" &&
      this.snapshot.combatants.some(c => c.id === id && c.tokenId === row.tokenId)
    if (mode === "relink") {
      if (
        this.snapshot.combatants.some(c => sheetId(c) === characterId) ||
        approvedMapLinks(this.snapshot, this.sdk.room.id, actor.id)
          .get(characterId)
          ?.some(other => other !== row.tokenId)
      )
        throw new Error("Лист уже связан с другим участником или токеном.")
      for (const target of targets) {
        if (!valid()) throw new Error("Сцена или привязка изменилась.")
        await approveLssBinding(this.sdk.room.id, actor.id, target, characterId)
      }
    }
    if (!valid()) throw new Error("Сцена или привязка изменилась.")
    await this.dispatch(command)
    if (mode === "local") {
      for (const target of targets) {
        if (
          valid() &&
          this.snapshot.combatants.some(
            c => c.id === id && c.localLssId === characterId,
          ) &&
          isLssBindingApproved(this.sdk.room.id, actor.id, target, characterId)
        )
          await approveLssBinding(this.sdk.room.id, actor.id, target, null)
      }
    }
  }

  bindLssToken = async (tokenId: string, entry: LssRosterEntry): Promise<void> => {
    const actor = this.requireActor()
    if (actor.role !== "GM") throw new Error("Привязку может менять только ведущий.")
    const epoch = this.sceneEpoch
    const item = this.snapshot.items.find(row => row.id === tokenId)
    if (!item || item.type !== "IMAGE" || !["CHARACTER", "MOUNT"].includes(item.layer))
      throw new Error("Токен недоступен в текущей сцене.")
    const id = entry.characterId.toLowerCase()
    if (this.snapshot.combatants.some(c => c.localLssId === id))
      throw new Error(
        "У персонажа есть локальная карточка. В разделе Long Story Short нажмите «Снова связать».",
      )
    const base = this.snapshot.tokenProfiles[tokenId] ?? readTokenProfile(item)
    if (base.lss && sheetId(base) !== id)
      throw new Error("Токен уже привязан. Сначала отвяжите прежнего персонажа.")
    if (
      approvedMapLinks(this.snapshot, this.sdk.room.id, actor.id)
        .get(id)
        ?.some(other => other !== tokenId)
    )
      throw new Error("Персонаж уже привязан к другому токену. Сначала отвяжите его.")
    let row = this.snapshot.combatants.find(c => sheetId(c) === id)
    if (!row) {
      await this.importLssCharacters([entry])
      if (this.sceneEpoch !== epoch)
        throw new Error("Сцена изменилась. Повторите привязку.")
      row = this.snapshot.combatants.find(c => sheetId(c) === id)
    }
    if (!row) throw new Error("Не удалось добавить персонажа в REcombat.")
    if (row.tokenId !== tokenId) {
      if (!isLssParticipant(row))
        throw new Error("Персонаж уже привязан к другому токену.")
      await this.dispatch({
        kind: "lssToken",
        id: row.id,
        tokenId,
        base,
        ...(row.tokenId ? { previousTokenId: row.tokenId } : {}),
      })
    }
    if (
      this.sceneEpoch !== epoch ||
      !this.snapshot.combatants.some(c => c.tokenId === tokenId && sheetId(c) === id)
    )
      throw new Error("Привязка изменилась. Проверьте токен.")
    await approveLssBinding(this.sdk.room.id, actor.id, tokenId, id)
    if (row.tokenId && row.tokenId !== tokenId)
      await approveLssBinding(this.sdk.room.id, actor.id, row.tokenId, null)
  }

  unbindLssToken = async (tokenId: string): Promise<void> => {
    const actor = this.requireActor()
    if (actor.role !== "GM") throw new Error("Привязку может менять только ведущий.")
    const row = this.snapshot.combatants.find(c => c.tokenId === tokenId)
    if (!row || !isLssParticipant(row))
      return this.saveTokenProfile(tokenId, { lss: null })
    await this.dispatch({
      kind: "lssToken",
      id: row.id,
      tokenId,
      previousTokenId: tokenId,
      base: null,
    })
    await approveLssBinding(this.sdk.room.id, actor.id, tokenId, null)
  }

  saveTokenProfile = async (
    tokenId: string,
    value: TokenProfilePatch,
    options?: { lssHpBase?: number },
  ): Promise<void> => {
    const actor = this.requireActor()
    const item = this.snapshot.items.find(item => item.id === tokenId)
    if (!item) throw new Error("Токен уже удалён из сцены.")
    const patch = normalizeTokenPatch(value)
    if (!patch) throw new Error("Проверьте значения карточки и ссылку на персонажа LSS.")
    const stored = item.metadata?.[TOKEN_DATA_KEY]
    const savedProfile =
      stored && typeof stored === "object" && "schema" in stored && stored.schema === 1
        ? normalizeTokenProfile(stored)
        : null
    const previousLink = (this.snapshot.tokenProfiles[tokenId] ?? savedProfile)?.lss
    const managed = previousLink?.sync && previousLink.provider === "character-api"
    if (
      managed &&
      (previousLink.paused || this.snapshot.removedTokenIds.includes(tokenId)) &&
      (patch.hp !== undefined || patch.tempHp !== undefined)
    )
      throw new Error(pausedMessage)
    let healthAction: LssRequestedAction | undefined
    if (
      patch.lss !== undefined &&
      (managed || patch.lss?.provider === "character-api") &&
      [patch.hp, patch.tempHp, patch.maxHp, patch.ac].some(value => value !== undefined)
    )
      throw new Error("Сначала сохраните привязку LSS, затем измените показатели.")
    if (managed && patch.hp !== undefined) {
      if (patch.tempHp !== undefined)
        throw new Error("Изменяйте текущие и временные ХП по отдельности.")
      if (previousLink?.unavailable?.includes("hp"))
        throw new Error("ХП персонажа LSS недоступны. Проверьте данные в листе.")
      if (!Number.isSafeInteger(options?.lssHpBase) || !Number.isSafeInteger(patch.hp))
        throw new Error("Измените ХП через урон или лечение либо откройте лист LSS.")
      const base = this.snapshot.tokenProfiles[tokenId] ?? readTokenProfile(item)
      this.authorize({ kind: "token", tokenId, base, patch: {} }, actor)
      const healthDelta = patch.hp - options!.lssHpBase!
      if (healthDelta)
        healthAction = {
          type: healthDelta < 0 ? "health.damage" : "health.heal",
          amount: Math.abs(healthDelta),
        }
      delete patch.hp
    }
    if (managed && patch.tempHp !== undefined) {
      const base = this.snapshot.tokenProfiles[tokenId] ?? readTokenProfile(item)
      this.authorize({ kind: "token", tokenId, base, patch: {} }, actor)
      healthAction = { type: "hp.temp.set", amount: patch.tempHp }
      delete patch.tempHp
    }
    if (patch.lss !== undefined) {
      const current = this.snapshot.combatants.find(c => c.tokenId === tokenId)
      const id = sheetId(patch)
      if (id && this.snapshot.combatants.some(c => c.localLssId === id))
        throw new Error(
          "В разделе Long Story Short нажмите «Снова связать» для локальной карточки.",
        )
      const imported =
        id && this.snapshot.combatants.find(c => c.id === lssParticipantId(id))
      if (current && isLssParticipant(current) && !id) {
        await this.unbindLssToken(tokenId)
        delete patch.lss
      } else if (id && (imported || current?.localLssId)) {
        await this.bindLssToken(tokenId, {
          characterId: id,
          name: imported ? imported.name : current!.name,
        })
        delete patch.lss
      } else if (current && isLssParticipant(current)) {
        throw new Error("Сначала отвяжите прежнего персонажа LSS.")
      }
    }
    if (
      !Object.keys(patch).length &&
      (this.snapshot.tokenProfiles[tokenId] || savedProfile)
    ) {
      if (healthAction) await requestLssAction(this, tokenId, healthAction)
      return
    }
    await this.dispatch({
      kind: "token",
      tokenId,
      patch,
      base:
        this.snapshot.tokenProfiles[tokenId] ??
        readTokenProfile(item, actor.role === "GM" ? "npc" : "pc"),
    })
    if (
      actor.role === "GM" &&
      patch.lss !== undefined &&
      (patch.lss?.provider === "character-api" ||
        previousLink?.provider === "character-api")
    ) {
      await approveLssBinding(
        this.sdk.room.id,
        actor.id,
        tokenId,
        patch.lss?.provider === "character-api" ? patch.lss.characterId : null,
      )
    }
    if (healthAction) await requestLssAction(this, tokenId, healthAction)
  }

  private conditionTarget(target: { id: string } | { tokenId: string }): ConditionTarget {
    if ("id" in target) {
      const combatant = this.snapshot.combatants.find(row => row.id === target.id)
      return combatant?.tokenId &&
        lssTarget(combatant, this.snapshot.items) !== combatant.id
        ? this.conditionTarget({ tokenId: combatant.tokenId })
        : target
    }
    const actor = this.requireActor()
    const item = this.snapshot.items.find(row => row.id === target.tokenId)
    if (!item) throw new Error("Токен уже удалён из сцены.")
    return {
      tokenId: target.tokenId,
      base:
        this.snapshot.tokenProfiles[target.tokenId] ??
        readTokenProfile(item, actor.role === "GM" ? "npc" : "pc"),
    }
  }

  addCondition = async (
    target: { id: string } | { tokenId: string },
    effect: Omit<ConditionEffect, "id" | "remaining" | "lssId" | "awaitingRemoval">,
  ): Promise<void> => {
    const resolved = this.conditionTarget(target)
    const current =
      "tokenId" in resolved
        ? this.snapshot.tokenProfiles[resolved.tokenId]?.conditions ??
          resolved.base.conditions
        : this.snapshot.combatants.find(row => row.id === resolved.id)?.conditions
    if (
      (current?.length ?? 0) >= 64 &&
      !(
        effect.condition === "exhaustion" &&
        current?.some(item => item.condition === "exhaustion")
      )
    )
      throw new Error(
        "На участнике может быть не более 64 активных источников состояний.",
      )
    const next = normalizeCondition({
      ...effect,
      lssId: undefined,
      id: this.uuid(),
      remaining: effect.duration,
    })
    if (!next) throw new Error("Проверьте параметры состояния.")
    const command: Command = { kind: "conditionAdd", target: resolved, effect: next }
    this.authorize(command, this.requireActor())
    const profile = conditionProfile(this.snapshot, resolved)
    const owner = sheetId(profile)
    if (owner && profile && publishesCondition(profile.lss, next.condition)) {
      checkSheetCondition(profile, next.condition)
      const linked = current?.find(
        e => e.lssId === owner && e.condition === next.condition,
      )
      if (linked?.awaitingRemoval)
        throw new Error("Сначала подтвердите снятие состояния в LSS.")
      if (!linked || next.condition === "exhaustion") {
        await writeSheetCondition(this, resolved, owner, next.condition, true, next.level)
        if (next.duration !== null || next.source || linked) {
          const remote = await waitForEffect(this, resolved, owner, next.condition)
          await this.updateCondition(target, remote.id, {
            duration: next.duration,
            source: next.source,
            timing: next.timing,
          })
        }
        return
      }
      next.lssId = owner
    }
    await this.dispatch(command)
  }

  removeCondition = async (
    target: { id: string } | { tokenId: string },
    effectId: string,
  ): Promise<void> => {
    const resolved = this.conditionTarget(target)
    const command: Command = { kind: "conditionRemove", target: resolved, effectId }
    this.authorize(command, this.requireActor())
    const profile = conditionProfile(this.snapshot, resolved)
    const effect = profile?.conditions?.find(e => e.id === effectId)
    if (profile && effect?.lssId && effect.lssId === sheetId(profile)) {
      checkSheetCondition(profile, effect.condition)
      if (
        !profile.conditions?.some(
          other =>
            other.id !== effectId &&
            other.lssId === effect.lssId &&
            other.condition === effect.condition &&
            !other.awaitingRemoval,
        )
      ) {
        await writeSheetCondition(this, resolved, effect.lssId, effect.condition, false)
        return
      }
    }
    await this.dispatch(command)
  }

  updateCondition = async (
    target: { id: string } | { tokenId: string },
    effectId: string,
    patch: ConditionPatch,
  ): Promise<void> => {
    if (!Object.keys(patch).length) return
    const resolved = this.conditionTarget(target)
    const effects =
      "tokenId" in resolved
        ? this.snapshot.tokenProfiles[resolved.tokenId]?.conditions ??
          resolved.base.conditions
        : this.snapshot.combatants.find(row => row.id === resolved.id)?.conditions
    const existing = effects?.find(effect => effect.id === effectId)
    if (!existing) throw new Error("Состояние уже снято или его срок истёк.")
    if (patch.level !== undefined && existing.condition !== "exhaustion")
      throw new Error("Уровень можно указать только для истощения.")
    const changes = normalizeConditionPatch(patch)
    if (!changes) throw new Error("Проверьте параметры состояния.")
    const command: Command = {
      kind: "conditionUpdate",
      target: resolved,
      effectId,
      patch: changes,
    }
    this.authorize(command, this.requireActor())
    const profile = conditionProfile(this.snapshot, resolved)
    if (profile && existing.lssId && existing.lssId === sheetId(profile)) {
      checkSheetCondition(profile, existing.condition)
      if (existing.awaitingRemoval) throw new Error("Дождитесь снятия состояния в LSS.")
      if (changes.level !== undefined) {
        await writeSheetCondition(
          this,
          resolved,
          existing.lssId,
          existing.condition,
          true,
          changes.level,
        )
        delete changes.level
        if (!Object.keys(changes).length) return
      }
    }
    await this.dispatch(command)
  }

  addTokens = async (
    items: Item[],
    options: { initiative?: TokenInitiative } = {},
  ): Promise<void> => {
    const actor = this.requireActor()
    const unique = [...new Map(items.map(item => [item.id, item])).values()]
    const candidates = unique
      .filter(item => !this.snapshot.combatants.some(c => c.tokenId === item.id))
      .map(item => {
        const latest = this.snapshot.items.find(current => current.id === item.id)
        if (!latest && actor.role !== "GM" && this.snapshot.settings.playerEdit === "own")
          throw new Error("Выберите токен персонажа в текущей сцене.")
        return latest ?? item
      })
      .filter(
        item =>
          item.type === "IMAGE" &&
          ["CHARACTER", "MOUNT"].includes(item.layer) &&
          (actor.role === "GM" || item.visible),
      )
    // Validate the whole selection before dispatching any optimistic add, so a
    // denied token cannot leave an authorized part of the batch registered.
    for (const item of candidates) this.authorizeTokenRegistration(item.id, actor)
    if (
      (options.initiative ?? this.snapshot.settings.tokenInitiative) === "roll" &&
      candidates.some(item => {
        const profile = this.snapshot.tokenProfiles[item.id] ?? readTokenProfile(item)
        return profile.lss?.sync && profile.lss.provider === "character-api"
      })
    )
      throw new Error(
        "Для токена LSS сначала выберите добавление без броска, затем нажмите «Бросить» в карточке участника.",
      )
    await Promise.all(
      candidates.map(item => {
        const profile =
          this.snapshot.tokenProfiles[item.id] ??
          readTokenProfile(item, actor.role === "GM" ? "npc" : "pc")
        const initiative = options.initiative ?? this.snapshot.settings.tokenInitiative
        const result =
          initiative === "roll"
            ? this.makeRoll(profile.bonus, {
                ...this.snapshot.settings,
                rollMode: profile.rollMode ?? this.snapshot.settings.rollMode,
              })
            : undefined
        return this.dispatch({
          kind: "add",
          initiative,
          combatant: {
            ...this.newCombatant(item.name || "Без имени", actor),
            ...profile,
            id: `token:${item.id}`,
            tokenId: item.id,
            ...(result ? { initiative: result.total, lastRoll: result } : {}),
            ...(initiative === "empty" ? { initiative: null } : {}),
          },
        })
      }),
    )
  }

  private newCombatant(name: string, actor: Actor): Combatant {
    return {
      id: `manual:${this.uuid()}`,
      name: name.trim() || "Участник",
      ownerId: actor.id,
      initiative: null,
      bonus: 0,
      hp: 10,
      maxHp: 10,
      ac: 10,
      faction: actor.role === "GM" ? "npc" : "pc",
    }
  }

  addManual = async (name: string): Promise<void> => {
    const actor = this.requireActor()
    await this.dispatch({ kind: "add", combatant: this.newCombatant(name, actor) })
  }

  roll = async (id: string): Promise<void> => {
    const combatant = this.snapshot.combatants.find(c => c.id === id)
    if (!combatant) throw new Error("Участник уже удалён из боя.")
    if (combatant.lss?.paused) throw new Error(pausedMessage)
    if (
      lssTarget(combatant) &&
      combatant.lss?.sync &&
      combatant.lss.provider === "character-api"
    ) {
      this.requireActor()
      if (!canRollInitiative(this.snapshot, combatant))
        throw new Error("Бросать инициативу можно только своим персонажам.")
      await requestLssAction(this, lssTarget(combatant, this.snapshot.items)!, {
        type: "initiative.roll",
        intent: combatant.rollMode ?? this.snapshot.settings.rollMode,
      })
      return
    }
    await this.dispatch({
      kind: "roll",
      id,
      result: this.makeRoll(combatant.bonus, {
        ...this.snapshot.settings,
        rollMode: combatant.rollMode ?? this.snapshot.settings.rollMode,
      }),
    })
  }

  startCombat = async (): Promise<void> => {
    const ordered = orderedCombatants(this.snapshot)
    if (!ordered.length) throw new Error("Добавьте хотя бы одного участника.")
    await this.dispatch({
      kind: "turn",
      combatantId: ordered[0].id,
      round: 1,
      active: true,
      expectedEventId: this.snapshot.turn.eventId,
    })
  }

  endCombat = async (): Promise<void> => {
    await this.dispatch({
      kind: "turn",
      combatantId: null,
      round: this.snapshot.turn.round,
      active: false,
      expectedEventId: this.snapshot.turn.eventId,
    })
  }

  advance = async (direction: 1 | -1): Promise<void> => {
    const state = this.snapshot
    if (!state.turn.active) {
      await this.startCombat()
      return
    }
    const ordered = orderedCombatants(state)
    if (!ordered.length) throw new Error("Добавьте хотя бы одного участника.")
    const index = ordered.findIndex(c => c.id === state.turn.combatantId)
    const next = index < 0 ? 0 : (index + direction + ordered.length) % ordered.length
    const crossed = index >= 0 && (direction === 1 ? next <= index : next >= index)
    const round = Math.max(1, state.turn.round + (crossed ? direction : 0))
    await this.dispatch({
      kind: "turn",
      combatantId: ordered[next].id,
      round,
      active: true,
      expectedEventId: state.turn.eventId,
      direction,
    })
  }
}

export const store = new CombatStore()
