import OBR, { type Item, type Label, type Vector2 } from "@owlbear-rodeo/sdk"
import { CONDITION_HINT } from "./conditionBadges"
import { PREFIX } from "./types"

const TOOL_ID = `${PREFIX}/condition-inspect`
const MODE_ID = `${PREFIX}/condition-inspect-mode`
const LOCAL_HINT = `${PREFIX}/condition-hover`
type HoverSdk = Pick<typeof OBR, "tool" | "scene" | "player">

/** Local hover feedback for the optional Owlbear condition-inspection tool. */
export async function startConditionHover(sdk: HoverSdk = OBR) {
  let active = false
  let destroyed = false
  let pointer: Vector2 | undefined
  let candidates: Item[] = []
  let current = ""
  let generation = 0
  let shown: string | undefined
  let queue = Promise.resolve()

  const markerAt = (point: Vector2) =>
    candidates.find(
      item =>
        Math.abs(item.position.x - point.x) <= 11 * Math.abs(item.scale.x) &&
        Math.abs(item.position.y - point.y) <= 11 * Math.abs(item.scale.y),
    )

  const show = (item?: Item) => {
    const text = item?.metadata[CONDITION_HINT]
    const key =
      item && typeof text === "string"
        ? JSON.stringify([item.id, text, item.position, item.scale])
        : ""
    if (key === current) return
    current = key
    const revision = ++generation
    queue = queue
      .catch(() => undefined)
      .then(async () => {
        if (shown) {
          await sdk.scene.local.deleteItems([shown])
          shown = undefined
        }
        if (
          !item ||
          typeof text !== "string" ||
          !active ||
          destroyed ||
          revision !== generation
        )
          return
        const label: Label = {
          id: crypto.randomUUID(),
          type: "LABEL",
          name: "REcombat · подсказка состояния",
          description: text,
          createdUserId: sdk.player.id,
          lastModifiedUserId: sdk.player.id,
          lastModified: new Date().toISOString(),
          metadata: { [LOCAL_HINT]: true },
          position: {
            x: item.position.x + 14 * Math.abs(item.scale.x),
            y: item.position.y,
          },
          scale: { x: 1, y: 1 },
          rotation: 0,
          zIndex: 1100,
          visible: true,
          locked: true,
          layer: "TEXT",
          attachedTo: item.attachedTo,
          disableHit: true,
          disableAutoZIndex: true,
          disableAttachmentBehavior: ["ROTATION", "SCALE", "COPY"],
          text: {
            plainText: text,
            richText: [{ type: "paragraph", children: [{ text }] }],
            type: "PLAIN",
            width: "AUTO",
            height: "AUTO",
            style: {
              fontFamily: "Roboto",
              fontWeight: 600,
              fontSize: 14,
              lineHeight: 1.2,
              textAlign: "LEFT",
              textAlignVertical: "MIDDLE",
              padding: 6,
              fillColor: "#fff4db",
              fillOpacity: 1,
              strokeColor: "#fff4db",
              strokeOpacity: 0,
              strokeWidth: 0,
            },
          },
          style: {
            backgroundColor: "#22231f",
            backgroundOpacity: 0.96,
            cornerRadius: 5,
            pointerDirection: "LEFT",
            pointerHeight: 4,
            pointerWidth: 4,
          },
        }
        await sdk.scene.local.addItems([label])
        shown = label.id
      })
      .catch(error => {
        if (revision === generation) current = ""
        console.warn("REcombat: не удалось показать подсказку состояния", error)
      })
  }

  const updateItems = (items: Item[]) => {
    candidates = items.filter(
      item => item.visible && typeof item.metadata[CONDITION_HINT] === "string",
    )
    if (active && pointer) show(markerAt(pointer))
  }
  let itemRevision = 0
  const unsubscribe = sdk.scene.local.onChange(items => {
    itemRevision++
    updateItems(items)
  })
  const readRevision = itemRevision
  void sdk.scene.local
    .getItems()
    .then(items => {
      if (destroyed) return
      const stale = items.filter(item => item.metadata[LOCAL_HINT]).map(item => item.id)
      if (stale.length) void sdk.scene.local.deleteItems(stale).catch(() => undefined)
      if (itemRevision === readRevision)
        updateItems(items.filter(item => !item.metadata[LOCAL_HINT]))
    })
    .catch(() => undefined)

  const clear = () => {
    pointer = undefined
    show()
  }
  const icon = new URL("conditions-inspect.svg", document.baseURI).href
  try {
    await sdk.tool.createMode({
      id: MODE_ID,
      icons: [{ icon, label: "Подсказки состояний", filter: { activeTools: [TOOL_ID] } }],
      onActivate: () => {
        active = true
      },
      onToolMove: (_context, event) => {
        pointer = event.pointerPosition
        if (active) show(markerAt(pointer))
      },
      onToolDown: clear,
      onToolDragStart: clear,
      onDeactivate: () => {
        active = false
        clear()
      },
      onKeyDown: (_context, event) => {
        if (event.key === "Escape") clear()
      },
    })
    await sdk.tool.create({
      id: TOOL_ID,
      icons: [{ icon, label: "Подсказки состояний REcombat" }],
      defaultMode: MODE_ID,
    })
  } catch (error) {
    unsubscribe()
    await sdk.tool.removeMode(MODE_ID).catch(() => undefined)
    throw error
  }
  return () => {
    destroyed = true
    active = false
    clear()
    unsubscribe()
    void sdk.tool.remove(TOOL_ID).catch(() => undefined)
    void sdk.tool.removeMode(MODE_ID).catch(() => undefined)
  }
}
