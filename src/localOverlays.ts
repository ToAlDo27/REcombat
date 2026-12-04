import { sameData } from "./sameData"
import OBR, { type Item, type BoundingBox } from "@owlbear-rodeo/sdk"

const hostFields = new Set([
  "id",
  "type",
  "createdUserId",
  "lastModifiedUserId",
  "lastModified",
])

interface SceneView {
  sceneKey: string
  ready: boolean
  actor: { id: string } | null
  items: Item[]
}

type CachedBounds = {
  geometry: string
  position: Item["position"]
  value: BoundingBox
}

const geometryOf = (token: Item) =>
  JSON.stringify([
    token.rotation,
    token.scale,
    "image" in token && token.image,
    "grid" in token && token.grid,
  ])

/** A translation does not change the size or shape of an axis-aligned box. */
function translateBounds(box: BoundingBox, dx: number, dy: number): BoundingBox {
  return {
    ...box,
    min: { x: box.min.x + dx, y: box.min.y + dy },
    max: { x: box.max.x + dx, y: box.max.y + dy },
    center: { x: box.center.x + dx, y: box.center.y + dy },
  }
}

export interface OverlayTools {
  base(view: SceneView, token: Item, kind: string, position: Item["position"]): Item
  getBounds(token: Item): Promise<BoundingBox>
}

export function localOverlays<View extends SceneView>(
  marker: string,
  build: (view: View, tools: OverlayTools) => Promise<Item[]>,
  sdk: Pick<typeof OBR, "scene"> = OBR,
) {
  const owned = (item: Item) => !!item.metadata[marker]
  const owner = crypto.randomUUID()
  const ids = new Map<string, string>()
  const bounds = new Map<string, CachedBounds>()
  let latest: View | undefined
  let version = 0
  let activeScene: string | undefined
  let running: Promise<void> | undefined
  let destroyed = false
  let lastError: unknown
  let retry: ReturnType<typeof setTimeout> | undefined
  let retryDelay = 250
  let handledVersion = -1

  const idFor = (key: string) => {
    let id = ids.get(key)
    if (!id) {
      id = crypto.randomUUID()
      ids.set(key, id)
    }
    return id
  }

  function base(
    snapshot: View,
    token: Item,
    kind: string,
    position: Item["position"],
  ): Item {
    return {
      id: idFor(`${token.id}/${kind}`),
      type: "ITEM",
      name: `REcombat · ${kind}`,
      createdUserId: snapshot.actor!.id,
      lastModifiedUserId: snapshot.actor!.id,
      lastModified: new Date().toISOString(),
      metadata: { [marker]: { owner, version: 1 } },
      position,
      rotation: 0,
      scale: { x: 1, y: 1 },
      zIndex: kind === "turn" ? 1000 : 1001,
      visible: token.visible,
      locked: true,
      layer: "TEXT",
      attachedTo: token.id,
      disableHit: true,
      disableAutoZIndex: true,
      disableAttachmentBehavior: ["ROTATION", "SCALE", "COPY"],
    }
  }

  async function getBounds(token: Item) {
    // The host accounts for image DPI, grid offset, rotation and non-uniform scale.
    const geometry = geometryOf(token)
    const cached = bounds.get(token.id)
    if (cached?.geometry === geometry)
      return translateBounds(
        cached.value,
        token.position.x - cached.position.x,
        token.position.y - cached.position.y,
      )
    const value = await sdk.scene.items.getItemBounds([token.id])
    if (
      ![
        value.width,
        value.height,
        value.center.x,
        value.center.y,
        value.min.x,
        value.min.y,
        value.max.x,
        value.max.y,
      ].every(Number.isFinite)
    ) {
      throw new Error("Некорректные границы токена")
    }
    // A late answer from an outdated snapshot must not become the reference
    // for subsequent movement or for a different scene.
    const current = latest?.items.find(item => item.id === token.id)
    if (
      current &&
      latest?.ready &&
      geometryOf(current) === geometry &&
      current.position.x === token.position.x &&
      current.position.y === token.position.y
    )
      bounds.set(token.id, { geometry, position: { ...token.position }, value })
    return value
  }

  const isCurrent = (revision: number, snapshot: View) =>
    !destroyed && version === revision && latest === snapshot && snapshot.ready

  async function reconcile(snapshot: View, revision: number) {
    if (!snapshot.ready || !snapshot.actor) {
      activeScene = undefined
      ids.clear()
      bounds.clear()
      return
    }
    if (activeScene !== snapshot.sceneKey) {
      const old = (await sdk.scene.local.getItems()).filter(owned)
      if (!isCurrent(revision, snapshot)) return
      if (old.length) await sdk.scene.local.deleteItems(old.map(item => item.id))
      if (!isCurrent(revision, snapshot)) return
      ids.clear()
      bounds.clear()
      activeScene = snapshot.sceneKey
    }
    const desired = await build(snapshot, { base, getBounds })
    if (!isCurrent(revision, snapshot)) return
    const existing = (await sdk.scene.local.getItems()).filter(owned)
    if (!isCurrent(revision, snapshot)) return
    const next = new Map(desired.map(item => [item.id, item]))
    const previous = new Map(existing.map(item => [item.id, item]))
    const removed = existing.filter(item => !next.has(item.id)).map(item => item.id)
    if (removed.length) await sdk.scene.local.deleteItems(removed)
    if (!isCurrent(revision, snapshot)) return
    const added = desired.filter(item => !previous.has(item.id))
    if (added.length) await sdk.scene.local.addItems(added)
    if (!isCurrent(revision, snapshot)) return
    const changed = new Map<string, Partial<Item>>()
    for (const item of desired) {
      const current = previous.get(item.id)
      if (!current) continue
      const patch = Object.fromEntries(
        Object.entries(item).filter(
          ([key, value]) =>
            !hostFields.has(key) && !sameData(current[key as keyof Item], value),
        ),
      )
      if (Object.keys(patch).length) changed.set(item.id, patch)
    }
    if (changed.size)
      await sdk.scene.local.updateItems(
        [...changed.keys()].map(id => previous.get(id)!),
        drafts => {
          for (const draft of drafts) Object.assign(draft, changed.get(draft.id))
        },
      )
    const tokenIds = new Set(snapshot.items.map(item => item.id))
    for (const [key, id] of ids) if (!next.has(id)) ids.delete(key)
    for (const key of bounds.keys()) if (!tokenIds.has(key)) bounds.delete(key)
  }

  function schedule() {
    if (running || destroyed) return
    running = (async () => {
      while (!destroyed && latest && handledVersion !== version) {
        const revision = version
        const snapshot = latest
        try {
          await reconcile(snapshot, revision)
          lastError = undefined
          retryDelay = 250
        } catch (error) {
          if (String(error) !== String(lastError)) {
            console.warn("REcombat: не удалось обновить подписи токенов", error)
            if (OBR.isAvailable)
              void OBR.notification
                .show(
                  "REcombat · Ошибка отображения токенов. " +
                    (error instanceof Error ? error.message : String(error)),
                  "ERROR",
                )
                .catch(() => undefined)
          }
          lastError = error
          if (!destroyed && !retry && latest?.ready) {
            retry = setTimeout(() => {
              retry = undefined
              version++
              schedule()
            }, retryDelay)
            retryDelay = Math.min(8000, retryDelay * 2)
          }
        }
        handledVersion = revision
      }
    })().finally(() => {
      running = undefined
      // Do not lose an update that arrived as the reconciliation loop ended.
      if (!destroyed && latest && handledVersion !== version) schedule()
    })
  }

  return {
    render(snapshot: View) {
      if (destroyed) return
      latest = snapshot
      version++
      schedule()
    },
    async destroy() {
      destroyed = true
      clearTimeout(retry)
      version++
      await running
      if (latest?.ready) {
        const local = await sdk.scene.local.getItems()
        const mine = local.filter(
          item =>
            (item.metadata[marker] as { owner?: string } | undefined)?.owner === owner,
        )
        if (mine.length) await sdk.scene.local.deleteItems(mine.map(item => item.id))
      }
      ids.clear()
      bounds.clear()
    },
  }
}
