import OBR, { type Item, type Label, type Vector2 } from "@owlbear-rodeo/sdk"
import { CONDITION_HINT } from "./conditionBadges"
import { PREFIX } from "./types"

const TOOL_ID = `${PREFIX}/condition-inspect`
const MODE_ID = `${PREFIX}/condition-inspect-mode`
const LOCAL_HINT = `${PREFIX}/condition-hover`
type HoverSdk = Pick<typeof OBR, "tool" | "scene" | "player" | "viewport">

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

  // Labels use screen-sized text. Keep them clear of Owlbear's right toolbar
  // and flip below the marker when there isn't room above it.
  const place = async (item: Item, text: string) => {
    const offset = 14 * Math.abs(item.scale.y)
    const above = { x: item.position.x, y: item.position.y - offset }
    let position = above
    let pointerDirection: "DOWN" | "UP" = "DOWN"
    let width: number | "AUTO" = "AUTO"
    try {
      const [viewportWidth, top, bottom] = await Promise.all([
        sdk.viewport.getWidth(),
        sdk.viewport.transformPoint(above),
        sdk.viewport.transformPoint({ x: item.position.x, y: item.position.y + offset }),
      ])
      if (![viewportWidth, top.x, top.y, bottom.y].every(Number.isFinite))
        throw new Error("Некорректные координаты области просмотра")
      const context = document.createElement("canvas").getContext("2d")
      if (context) context.font = "600 14px Roboto, sans-serif"
      const measured = Math.ceil(context?.measureText(text).width ?? text.length * 9) + 18
      const available = Math.max(40, viewportWidth - 72)
      const boxWidth = Math.min(measured, available)
      if (measured > available) width = available
      const x = Math.max(
        8 + boxWidth / 2,
        Math.min(top.x, viewportWidth - 64 - boxWidth / 2),
      )
      pointerDirection = top.y < 42 ? "UP" : "DOWN"
      position = await sdk.viewport.inverseTransformPoint({
        x,
        y: pointerDirection === "DOWN" ? top.y : bottom.y,
      })
    } catch {
      // The scene can close while coordinates are being requested.
    }
    return { position, pointerDirection, width }
  }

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
        const layout = await place(item, text)
        if (!active || destroyed || revision !== generation) return
        const label: Label = {
          id: crypto.randomUUID(),
          type: "LABEL",
          name: "REcombat · подсказка состояния",
          description: text,
          createdUserId: sdk.player.id,
          lastModifiedUserId: sdk.player.id,
          lastModified: new Date().toISOString(),
          metadata: { [LOCAL_HINT]: true },
          position: layout.position,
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
            width: layout.width,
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
            pointerDirection: layout.pointerDirection,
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
