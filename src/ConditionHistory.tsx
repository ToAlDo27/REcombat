import { conditionDefinition } from "./conditions"
import type { ConditionEvent } from "./types"

export function ConditionHistory({ events }: { events: ConditionEvent[] }) {
  const action = {
    added: "добавлено",
    updated: "изменено",
    removed: "снято",
    expired: "срок истёк",
    restored: "восстановлено",
  }
  return (
    <details className="condition-history">
      <summary>Журнал состояний и раундов</summary>
      {events.length ? (
        <ol>
          {events
            .slice(-30)
            .reverse()
            .map(event => (
              <li key={event.id}>
                <strong>Раунд {event.round}</strong> · {event.name}:{" "}
                {conditionDefinition(event.condition).name} — {action[event.action]}
                {event.source ? ` (${event.source})` : ""}
              </li>
            ))}
        </ol>
      ) : (
        <p>Пока нет событий состояний.</p>
      )}
    </details>
  )
}
