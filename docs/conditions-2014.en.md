# Conditions and effects in REcombat

[Русский](conditions-2014.md) · [English guide](../README.en.md)

Open **Combatant conditions** from the panel, **Conditions** on an individual card or **Conditions · REcombat** from a token’s context menu. All three open the same window with a search field, target selector and event log. Players see the markers on the map. The GM and players apply the mechanical consequences, including any rolls and stat changes.

![Choosing a condition, a target and a duration](images/en-conditions.png)

## Applying an effect

The list follows the [2014 D&D Basic Rules](https://www.dndbeyond.com/sources/dnd/basic-rules-2014/appendix-a-conditions). Set exhaustion from level 1 to 6. **Cursed** is an additional effect whose consequences depend on the specific curse.

Each application can have its own source and duration. Leave the duration unset for manual removal or choose when to count down. A timer can tick when the round changes, at the beginning of the target’s turn or at its end. The next matching event counts as the first tick. Stepping back restores the remaining duration. Ending the encounter leaves expired effects expired.

You can change a source, its timing or its duration independently. For example, if two enemies poison the same hero, give each poison a separate timer. The marker stays until the last source is gone.

## Reading the map

Open **Token icons** to see the icon names. A small number shows the number of sources, except for exhaustion, where it shows the level. The log lists recent changes and round numbers.

The scene journal holds the shared state. Token metadata keeps a separate copy of the conditions so older clients can update HP and AC without overwriting them. See [LSS sync](lss-character-api.en.md) for effects linked to a character sheet.
