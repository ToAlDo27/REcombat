# REcombat · Owlbear Rodeo

[Русское руководство](README.md) · **English**  |  [Install](https://toaldo27.github.io/REcombat/en/)  |  [ZIP · RU](https://toaldo27.github.io/REcombat/downloads/REcombat-RU.zip) · [ZIP · EN](https://toaldo27.github.io/REcombat/downloads/REcombat-EN.zip)

Run combat on your Owlbear Rodeo map. Add heroes and enemies, roll initiative and apply damage to a group in one action. Tokens show hit points, Armor Class and conditions. Connect **Long Story Short** to keep character sheets in sync.

![REcombat · Battle map with a turn marker, HP bars and AC shields on tokens](docs/images/recombat.jpg)

## Installation

Choose a language for the room. Open the install page to copy the link, or use the address below.

| Interface | URL for **Install Link** | Self-hosting |
| --- | --- | --- |
| [English](https://toaldo27.github.io/REcombat/en/) | `https://toaldo27.github.io/REcombat/en/manifest.json` | [ZIP · EN](https://toaldo27.github.io/REcombat/downloads/REcombat-EN.zip) |
| [Русский](https://toaldo27.github.io/REcombat/) | `https://toaldo27.github.io/REcombat/manifest.json` | [ZIP · RU](https://toaldo27.github.io/REcombat/downloads/REcombat-RU.zip) |

1. In your Owlbear Rodeo room, open **⋮ Extras** in the bottom left and choose **Extensions**.
2. Click **+** next to the search box, paste the URL into **Install Link** and click **ADD**.
3. Under **My Extensions**, enable **REcombat (EN)** or **REcombat** by **ToAlDo27**. Open a scene and click the crossed swords in the top left.

<details>
<summary>Where to find Extensions and the + button</summary>

| Extras menu | Button next to the search box |
| --- | --- |
| ![Extras → Extensions](docs/images/extras.png) | ![Search → +](docs/images/addicon.png) |

</details>

**Switching languages.** Disable the current edition in the room, enable the other one and reload. Both read the same scene data. Keep just one edition enabled at a time.

**ZIP downloads** contain compiled files to serve at the root of your own HTTPS site. To use LSS, install from the URL in the table. LSS authorization is registered for `toaldo27.github.io`.

## Your first encounter

<table>
<tr>
<td width="44%" valign="top"><img src="docs/images/en-combat.png" alt="Eira’s turn with initiative 19, 28 of 32 HP, 5 temporary HP, AC 16 and the Poisoned icon"></td>
<td valign="top">

**1. Add combatants.** Right-click a token and choose **Add to REcombat**. To add a group, select tokens on the map and click **＋ Selected tokens**. You can also add a combatant by name without a token.

**2. Set initiative.** Type a value, click **Roll** on one card or choose **Roll initiative for all**. For local rolls, the GM can choose the die and roll normally, with advantage or with disadvantage.

**3. Click Start combat.** A yellow exclamation mark shows whose turn it is. **Previous**, **Next turn** and **End** stay at the top of the panel. The roster scrolls separately, so you can keep clicking the same spot across turns and rounds. Hover over a shortened name to see it in full.

**4. Remove combatants.** Check individual cards or use **Select all**, uncheck anyone staying in the fight and choose **Remove from combat**. The markers disappear. Map tokens and LSS sheets stay in place.

</td>
</tr>
</table>

Under **Combat settings**, the GM can choose the sort order, set how new tokens get their initiative, decide who can edit stats and let players advance turns. The GM can also hide NPC stats from players and toggle HP bars, AC shields and the turn marker separately.

## Compact combat and hidden stats

Compact combat is on by default. Only the Owlbear **GM** controls combat in this mode. To allow shared editing, select your name at the top of the panel and choose **Return to shared register**. To switch back, choose **Compact combat → Enable compact combat**. Each scene remembers your choice. Switching modes preserves the roster, turn and visibility settings.

- **GM** — click the eye next to a combatant to hide or show their HP and AC. To apply damage or healing, select a combatant, enter an amount and click the corresponding button.
- **Token owner** — you see your own stats. REcombat uses the player who placed the token on the Owlbear map to determine ownership. Keep this in mind if the GM placed the token for a player.
- **Other players** — hidden stats appear as a bar without numbers or a shield. The bar turns red below 10% HP. You can enter your own HP and AC estimates on the card. They last until you close the panel and do not change combat data.

Right-click a token and select **Token data · REcombat** to see available stats and conditions. Long Story Short checks access to the linked character sheet. When stats are hidden from a player, the card skips loading that sheet. A hooded portrait fills in for missing token images.

Visibility applies to the REcombat interface. Exact values remain in the shared Owlbear scene and token data.

## Hit points and Armor Class

Each token shows a **current / maximum HP** bar and an **AC** shield. The bar updates as the character takes damage or heals. It glows red below 10% HP. A blue overlay and a plus sign indicate temporary HP.

| Group damage | Temporary AC |
| --- | --- |
| ![Dealing 8 damage to two checked combatants](docs/images/en-damage.png) | ![Setting AC to 22 for one round](docs/images/en-ac.png) |
| Check cards in the list or select tokens on the map. Each target takes the full amount. | Set the AC value and number of rounds in the combatant’s settings. A blue shield replaces the steel shield. Base AC returns when the effect expires. |

For a local character, type `18` in the HP field to set the current value, `-8` to take damage or `+3` to heal. Damage consumes temporary HP first. A character with **18/20 HP and 5 temporary HP** has **15/20 HP** left after taking 8 damage. Healing stops at maximum HP.

Max HP ranges from 1 to 1,000,000, temporary HP from 0 to 1,000,000 and AC from 0 to 40. See the sync table below for linked characters.

## Conditions and rounds

Choose **Conditions** on a card, open the token’s context menu or click **Combatant conditions** in the panel. The window lists all 15 conditions from the 2014 D&D rules, including exhaustion levels, plus **Cursed**, an extra REcombat effect.

<img src="docs/images/en-conditions.png" width="720" alt="Applying the Poisoned condition to Eira for two rounds with goblin poison as the source">

- Enter a source and choose manual removal or a duration. The timer can tick at the next round, at the start of the combatant’s turn or at the end of their turn.
- Manage multiple sources separately. The log shows when effects started and ended. The GM and players apply the game rules themselves.
- Hover over an icon on a card for its name. On the map, first select the **REcombat condition tooltips** tool.

[More about conditions and timers](docs/conditions-2014.en.md)

## Long Story Short integration

Characters from [Long Story Short](https://longstoryshort.app/) can fight alongside local tokens. Players can keep their LSS sheets in regular browser tabs. The connection works without Vortex or a separate browser extension.

| Connect a room | Link a character to a token |
| --- | --- |
| ![Room code, automatic imports and the Add all to REcombat button](docs/images/en-lss.png) | ![Choosing Eira’s sheet by name and character ID](docs/images/en-bind.png) |

1. **GM** — open **Long Story Short → Connect LSS**, grant access and share the player code from your panel. The screenshots use a demo room.
2. **Player** — enter that code in your sheet’s **Room** menu and enable message sharing for public rolls. Keep the sheet open with edit access to receive commands from REcombat.
3. **GM** — enable automatic imports or click **Add all to REcombat**. Cards appear before tokens are placed. A separate setting controls whether players can see the room code.
4. Right-click a token, choose **Link LSS character** and select a character. To prepare a link in advance, click **From inventory** on the card and drag the chosen image onto the map. If several tokens use the same image, right-click the specific token.
5. Click **LSS sheet ↗** or choose **LSS character sheet** in the token menu. The full sheet opens in an Owlbear window if your account has access.

| Stat | What syncs |
| --- | --- |
| Initiative | A public initiative roll on the sheet updates the turn order. **Roll** in REcombat asks the linked sheet to roll. The result already includes the bonus. |
| Current and temporary HP | Changes on the sheet appear on the token. REcombat sends damage, healing and temporary HP changes to the sheet. Editing current HP sends the difference as damage or healing. |
| Max HP and base AC | Edit these on the LSS sheet. REcombat receives updates. Temporary AC applies to the current encounter. |
| Conditions | Fourteen conditions and the exhaustion level sync both ways. Cursed, sources and durations stay in REcombat. |

If a sheet leaves the LSS room, the card keeps its latest stats and sync pauses. Wait for the sheet to return or click **Make local**. **Reconnect** loads the stats from the sheet again. To restore a card removed from the fight, choose **Long Story Short → Return to combat**.

<details>
<summary>If the sheet did not respond or a condition is still active</summary>

Check edit access, the room connection and the sheet’s current values before repeating a command. If Unconscious is keeping Prone active, remove Unconscious first. If a duration expired without confirmation, open the sheet and click **×** next to **Removal pending**.

[Technical notes on the LSS Character API](docs/lss-character-api.en.md)

</details>

## Audio and round changes

<img src="docs/images/en-sound.png" width="520" alt="Personal volume, mute, round announcements and room sound settings">

A drum and chime start combat, a sword strike marks each turn and a horn announces the next round. The old round number slides down as the new one appears in the center of the map. Use **Sound settings** to hide the animation, adjust the volume or mute your own audio. The GM can disable sounds for the whole room.

If your browser blocks playback, click **Unmute**. You can then close the panel.

## Saving and playing together

Each Owlbear scene keeps its own encounter. Several players can fill out cards at the same time. Edits to different fields and individual damage or healing commands are recorded separately. When two people set the same field to an absolute value, the last entry in the scene journal wins.

Wait for **Saved** before leaving. Saving requires a connection to Owlbear. Reloading resumes the same fight. Each token keeps a copy of its confirmed stats. Deleting a scene also deletes its journal. Your volume preference stays in your browser.

<details>
<summary>Build and test from source · Node.js 22</summary>

```sh
npm ci
npx playwright install chromium
npm run check:release
npm test
npm run lint
npm run test:browser
npm run package
npm run test:package
```

Use `npm run dev` for local development. Set `VITE_BASE_PATH=/REcombat/` before building for that subdirectory. The build writes the Russian site to `dist/`, the English site to `dist/en/` and both ZIP files to `dist/downloads/`. See the [English translation file](src/locales/en.json).

The browser tests simulate Owlbear and LSS. Package tests use the bundled SDK and cover audio, switching languages, ZIP contents and the LSS callback page.

</details>

## Acknowledgments

Thank you to Battle-System for [Clash!](https://extensions.owlbear.rodeo/clash). Its approach to adding tokens and managing turn order shaped key design decisions in REcombat.

Thank you to the [Long Story Short (LSS)](https://longstoryshort.app/) team for access to the [Character API](https://longstoryshort.app/doc/developers/character-api/) and for helping us connect the two tools. Thanks to you, players can roll initiative on their character sheets and the GM can see the results in REcombat.

---

[ToAlDo27](https://github.com/ToAlDo27) · [MIT](LICENSE) · [Third-party code](THIRD_PARTY.md) · [Release notes](CHANGELOG.md) · [Source code](https://github.com/ToAlDo27/REcombat)
