import OBR, { type Item, type Metadata, type Player } from "@owlbear-rodeo/sdk"

// Interoperability with the published Clash! 3.00 item/scene/room data.
const prefix = "com.battle-system.clash/"
export const onList = prefix + "clash"
export const MAX_HP = 1_000_000
export const fields = ["initiative", "hp", "maxHp", "ac", "tempHp"] as const
export type Field = (typeof fields)[number]
export const keys = {
  initiative: prefix + "clash_initiative",
  hp: prefix + "clash_currentHP",
  maxHp: prefix + "clash_maxHP",
  ac: prefix + "clash_armorClass",
  tempHp: prefix + "clash_tempHP",
}
export const titles = {
  initiative: "Инициатива",
  hp: "ХП",
  maxHp: "Максимум ХП",
  ac: "КЗ",
  tempHp: "Временные ХП",
}
export interface Row {
  item: Item
  name: string
  values: Record<Field, number | null>
  hiddenStats: boolean
}
export interface ClashView {
  ready: boolean
  sceneKey: string
  actor: Pick<Player, "id" | "role" | "connectionId"> | null
  party: Player[]
  room: Metadata
  items: Item[]
  rows: Row[]
  activeId?: string
  round: number
  turnIndex: number
  error?: string
}
export const emptyView: ClashView = {
  ready: false,
  sceneKey: "",
  actor: null,
  party: [],
  room: {},
  items: [],
  rows: [],
  round: 1,
  turnIndex: 0,
}
const numeric = (v: unknown) =>
  (typeof v === "number" || (typeof v === "string" && v.trim())) &&
  Number.isFinite(Number(v))
    ? Number(v)
    : null

// Older Clash tokens may omit the temporary pool or save an empty input.
function temporaryHp(value: unknown) {
  return value == null || (typeof value === "string" && !value.trim())
    ? 0
    : numeric(value)
}

function project(
  items: Item[],
  scene: Metadata,
  room: Metadata,
  actor: NonNullable<ClashView["actor"]>,
  party: Player[],
  sceneKey: string,
): ClashView {
  const rows: Row[] = items
    .filter(i => i.metadata[onList] === true)
    .map(item => {
      const data = item.metadata
      const ally =
        item.createdUserId === actor.id ||
        party.some(p => p.role === "PLAYER" && p.id === item.createdUserId)
      return {
        item,
        name: String(data[prefix + "clash_unitName"] ?? item.name),
        values: {
          initiative: numeric(data[keys.initiative]),
          hp: numeric(data[keys.hp]),
          maxHp: numeric(data[keys.maxHp]),
          ac: numeric(data[keys.ac]),
          tempHp: temporaryHp(data[keys.tempHp]),
        },
        hiddenStats:
          actor.role === "PLAYER" &&
          !ally &&
          room[prefix + "setting_hide_enemy_info"] === true,
      }
    })
  const direction = room[prefix + "setting_reverselist"] ? 1 : -1
  rows.sort(
    (a, b) =>
      direction * ((a.values.initiative ?? 0) - (b.values.initiative ?? 0)) ||
      a.name.localeCompare(b.name),
  )
  const turnIndex = Math.max(
    0,
    Math.min(
      rows.length - 1,
      Math.trunc(numeric(scene[prefix + "setting_turncounter"]) ?? 0),
    ),
  )
  // Clash indexes the full sorted list, including rows hidden on the player's map.
  const active = rows[turnIndex]
  const visible = rows.filter(
    r =>
      actor.role === "GM" ||
      (r.item.visible && room[prefix + "setting_hideall"] !== true),
  )
  return {
    ready: true,
    sceneKey,
    actor,
    party,
    room,
    items: visible.map(r => r.item),
    rows: visible,
    activeId: active && visible.includes(active) ? active.item.id : undefined,
    round: numeric(scene[prefix + "setting_roundcounter"]) ?? 1,
    turnIndex,
  }
}

export function watchClash(publish: (view: ClashView) => void) {
  let generation = 0
  let stopped = false
  let detach: (() => void)[] = []
  async function load(ready: boolean) {
    const current = ++generation
    detach.forEach(stop => stop())
    detach = []
    publish(emptyView)
    if (!ready || stopped) return
    const sceneKey = crypto.randomUUID()
    let items: Item[] | undefined,
      scene: Metadata | undefined,
      room: Metadata | undefined,
      party: Player[] | undefined
    let actor: ClashView["actor"] = null
    function update() {
      if (!stopped && current === generation && items && scene && room && actor && party)
        publish(project(items, scene, room, actor, party, sceneKey))
    }
    try {
      detach = [
        OBR.scene.items.onChange(next => {
          items = next
          update()
        }),
        OBR.scene.onMetadataChange(next => {
          scene = next
          update()
        }),
        OBR.room.onMetadataChange(next => {
          room = next
          update()
        }),
        OBR.player.onChange(next => {
          actor = next
          update()
        }),
        OBR.party.onChange(next => {
          party = next
          update()
        }),
      ]
      const [initialItems, initialScene, initialRoom, id, role, connectionId, players] =
        await Promise.all([
          OBR.scene.items.getItems(),
          OBR.scene.getMetadata(),
          OBR.room.getMetadata(),
          OBR.player.getId(),
          OBR.player.getRole(),
          OBR.player.getConnectionId(),
          OBR.party.getPlayers(),
        ])
      items ??= initialItems
      scene ??= initialScene
      room ??= initialRoom
      actor ??= { id, role, connectionId }
      party ??= players
      update()
    } catch {
      if (!stopped && current === generation)
        publish({ ...emptyView, error: "Не удалось загрузить сцену Owlbear." })
    }
  }
  let unlisten: (() => void) | undefined
  OBR.onReady(() => {
    if (stopped) return
    unlisten = OBR.scene.onReadyChange(ready => void load(ready))
    const before = generation
    void OBR.scene.isReady().then(ready => {
      if (!stopped && before === generation) void load(ready)
    })
  })
  return () => {
    stopped = true
    generation++
    unlisten?.()
    detach.forEach(stop => stop())
  }
}

export interface Edit {
  id: string
  field: Field | "damage" | "heal"
  value: number
}
export function parseInput(field: Edit["field"], raw: string) {
  const n = Number(raw.trim())
  if (
    !raw.trim() ||
    !Number.isSafeInteger(n) ||
    Math.abs(n) > (field === "damage" ? 2 * MAX_HP : MAX_HP) ||
    (field === "ac" && (n < 0 || n > 40)) ||
    ((field === "hp" || field === "tempHp") && n < 0) ||
    ((field === "damage" || field === "heal") && n < 1) ||
    (field === "maxHp" && n < 1)
  )
    throw new Error(
      field === "heal"
        ? "Введите целое лечение от 1 до 1 000 000."
        : field === "damage"
          ? "Введите целый урон от 1 до 2 000 000."
          : field === "ac"
            ? "Введите целое КЗ от 0 до 40."
            : "Проверьте значение поля «" + titles[field] + "».",
    )
  return n
}
export function parseCell(id: string, field: Field, input: string): Edit {
  const raw = input.trim().replace(/^−/, "-")
  if (field === "hp" && /^[+-]\d+$/.test(raw)) {
    const operation = raw[0] === "+" ? "heal" : "damage"
    return { id, field: operation, value: parseInput(operation, raw.slice(1)) }
  }
  return { id, field, value: parseInput(field, raw) }
}

export async function saveEdits(edits: Edit[], view: ClashView, requestId: string) {
  for (const edit of edits) {
    const row = view.rows.find(r => r.item.id === edit.id)
    if (!view.ready || !row || (row.hiddenStats && edit.field !== "initiative"))
      throw new Error("Строка недоступна.")
  }
  const ids = [...new Set(edits.map(e => e.id))]
  await OBR.scene.items.updateItems(ids, drafts => {
    for (const edit of edits) {
      const token = drafts.find(i => i.id === edit.id)
      if (
        !token ||
        token.metadata[onList] !== true ||
        (!token.visible && view.actor?.role !== "GM")
      )
        throw new Error("Токен вышел из боя.")
      if (edit.field === "damage" || edit.field === "heal") {
        // Keep the receipt with the two pools so that a duplicate delivery cannot hit twice.
        const receiptKey = "com.toaldo27.recombat/clash-damage-receipts"
        const stored = token.metadata[receiptKey]
        const recent: string[] = Array.isArray(stored)
          ? stored.filter((s): s is string => typeof s === "string")
          : []
        if (recent.includes(requestId)) continue
        const hp = numeric(token.metadata[keys.hp])
        const temp = temporaryHp(token.metadata[keys.tempHp])
        if (
          hp === null ||
          temp === null ||
          !Number.isSafeInteger(hp) ||
          !Number.isSafeInteger(temp) ||
          temp < 0
        )
          throw new Error("Проверьте ХП токена «" + token.name + "».")
        if (edit.field === "heal") {
          const maximum = numeric(token.metadata[keys.maxHp]) ?? MAX_HP
          token.metadata[keys.hp] = String(Math.min(maximum, hp + edit.value))
        } else {
          const absorbed = Math.min(temp, edit.value)
          token.metadata[keys.tempHp] = String(temp - absorbed)
          token.metadata[keys.hp] = String(Math.max(0, hp - (edit.value - absorbed)))
        }
        token.metadata[receiptKey] = [...recent.slice(-31), requestId]
      } else {
        token.metadata[keys[edit.field]] = String(edit.value)
      }
    }
  })
}
