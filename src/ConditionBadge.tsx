import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { ConditionIcon } from "./ConditionIcon"
import type { ConditionId } from "./types"

/** A named pictogram with a viewport-clamped hint for pointer and keyboard users. */
export function ConditionBadge({
  id,
  label,
  count,
  effect,
}: {
  id: ConditionId
  label: string
  count: number
  effect?: boolean
}) {
  const trigger = useRef<HTMLSpanElement>(null)
  const bubble = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const pointer = useRef(false)
  const focused = useRef(false)
  const dismissed = useRef(false)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  const show = () => {
    clearTimeout(timer.current)
    if (!dismissed.current && trigger.current)
      setAnchor(trigger.current.getBoundingClientRect())
  }
  const hideLater = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (!pointer.current && !focused.current) {
        setAnchor(null)
        setPosition(null)
        dismissed.current = false
      }
    }, 140)
  }

  useLayoutEffect(() => {
    if (!anchor || !bubble.current) return
    const { width, height } = bubble.current.getBoundingClientRect()
    const left = Math.max(
      8,
      Math.min(anchor.left + anchor.width / 2 - width / 2, innerWidth - width - 8),
    )
    const top = anchor.top >= height + 8 ? anchor.top - height - 6 : anchor.bottom + 6
    setPosition({ left, top })
  }, [anchor, label])

  useEffect(() => {
    if (!anchor) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dismissed.current = true
        setAnchor(null)
        setPosition(null)
      }
    }
    const onScroll = () => {
      if (trigger.current) setAnchor(trigger.current.getBoundingClientRect())
    }
    window.addEventListener("keydown", dismiss)
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", onScroll)
    return () => {
      window.removeEventListener("keydown", dismiss)
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", onScroll)
    }
  }, [anchor])
  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <>
      <span
        ref={trigger}
        role="img"
        tabIndex={0}
        aria-label={label}
        className={`condition-card-icon${effect ? " effect" : ""}`}
        onPointerEnter={() => {
          pointer.current = true
          show()
        }}
        onPointerLeave={() => {
          pointer.current = false
          dismissed.current = false
          hideLater()
        }}
        onFocus={() => {
          focused.current = true
          show()
        }}
        onBlur={() => {
          focused.current = false
          dismissed.current = false
          hideLater()
        }}
      >
        <ConditionIcon id={id} />
        {(count > 1 || id === "exhaustion") && <small aria-hidden="true">{count}</small>}
      </span>
      {anchor &&
        createPortal(
          <span
            ref={bubble}
            role="tooltip"
            className="condition-tooltip"
            style={{
              left: position?.left ?? 0,
              top: position?.top ?? 0,
              visibility: position ? "visible" : "hidden",
            }}
            onPointerEnter={() => {
              pointer.current = true
              clearTimeout(timer.current)
            }}
            onPointerLeave={() => {
              pointer.current = false
              hideLater()
            }}
          >
            {label}
          </span>,
          document.body,
        )}
    </>
  )
}
