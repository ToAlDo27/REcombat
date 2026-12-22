import { useState } from "react"
import type { Image, Item } from "@owlbear-rodeo/sdk"
import type { TokenProfile } from "./types"
import { stats } from "./HealthBar"
import "./token-visuals.css"

const paths = {
  dice: "M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2Z M7.5 7.5h.3 M16.2 7.5h.3 M12 12h.3 M7.5 16.5h.3 M16.2 16.5h.3",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  hidden:
    "M3 3l18 18 M9 5.4A10 10 0 0 1 12 5c6 0 10 7 10 7s-1 2-3 4 M15 18.5A10 10 0 0 1 12 19C6 19 2 12 2 12s1.3-2.4 4-4.6 M9 10a3 3 0 0 0 4 4",
  edit: "M4 16 16.5 3.5a2.8 2.8 0 0 1 4 4L8 20l-5 1z M14.5 5.5l4 4",
  damage: "m5 19 4-4 M3 18l3 3 M5 11l8 8 M8 13 18 3l4-1-1 4-10 10",
  heal: "M12 21C7 17 2 13.5 2 8.5a5.5 5.5 0 0 1 10-3 5.5 5.5 0 0 1 10 3c0 5-5 8.5-10 12.5 M9 11h6m-3-3v6",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
}

export function SymbolIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}

const unknownPortrait = new URL("./assets/unknown-portrait.webp", import.meta.url).href

export function Portrait({ item }: { item?: Item }) {
  const src = item?.type === "IMAGE" ? (item as Image).image?.url?.trim() : undefined
  return <PortraitImage key={src} src={src} />
}

function PortraitImage({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false)
  const unknown = !src || failed
  return (
    <span className={unknown ? "portrait unknown" : "portrait"} aria-hidden="true">
      <img
        src={unknown ? unknownPortrait : src}
        alt=""
        referrerPolicy="no-referrer"
        onError={unknown ? undefined : () => setFailed(true)}
      />
    </span>
  )
}

export function Armor({ c, estimate }: { c: TokenProfile; estimate?: number }) {
  const guessed = estimate !== undefined
  return (
    <span
      className={`armor-icon${
        guessed ? " estimated estimate-value" : c.temporaryAc ? " temporary" : ""
      }`}
      title={guessed ? "Оценка КЗ игроков" : undefined}
      aria-label={guessed ? "Оценка КЗ " + estimate : undefined}
    >
      <svg viewBox="0 0 30 34" aria-hidden="true">
        <path
          d="M15 1 29 6 27 21Q26 26 15 33 4 26 3 21L1 6Z"
          fill="currentColor"
          stroke={guessed ? "#f7d58a" : "#c6d3db"}
          strokeWidth="1.4"
        />
        <path
          d="M15 4 26 8 24 20Q23 24 15 29Z"
          fill={guessed ? "#573c20" : "#192d43"}
          opacity=".58"
        />
        <path d="M4 8 15 4 26 8" stroke="#f1fafc" fill="none" opacity=".55" />
      </svg>
      <b
        style={
          guessed && String(estimate).length > 2
            ? { fontSize: Math.max(5, 23 / String(estimate).length) }
            : undefined
        }
      >
        {guessed ? "≈" + estimate : stats(c).ac}
      </b>
    </span>
  )
}
