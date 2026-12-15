# Connecting REcombat to the LSS Character API

[Русский](lss-character-api.md) · [English guide](../README.en.md)

Both editions use the public OAuth client `recombat`. REcombat supplies the client ID when connecting and refreshing access. The LSS consent screen identifies the app by its domain, `toaldo27.github.io`.

| Setting | Value |
| --- | --- |
| Russian site | `https://toaldo27.github.io/REcombat/` |
| English site | `https://toaldo27.github.io/REcombat/en/` |
| Origin | `https://toaldo27.github.io` |
| Shared redirect URI | `https://toaldo27.github.io/REcombat/lss-callback.html` |
| Scopes | `room:read room:command` |
| Authorization | OAuth Authorization Code with PKCE S256, public client |

On December 12, 2026, the project’s [authorization check](https://longstoryshort.app/doc/developers/character-api/reference/authorization/) used `GET /oauth/authorize/validate` to confirm the origin, redirect URI and scopes without creating a room. The origin can request tokens, roster data, events and commands and read the `Retry-After` header. The browser extension code does not call the validation endpoint.

The callback page, available since 0.6.8, sends its response only to the window that opened it at the registered origin. A local development server on localhost cannot receive it. Playwright tests simulate the registered origin in an isolated context. Access tokens stay in the GM’s browser and are excluded from shared scene data.

## Room connection

The [LSS authorization request](https://longstoryshort.app/doc/developers/character-api/reference/authorization/) sends a suggested room name such as `Recombat-A18CD2`. The suffix uses the first six alphanumeric characters of the Owlbear room ID in uppercase. The invite code is separate. REcombat always uses the complete `ext_room_id` and includes the stored `room_id` on reconnection. Rooms can share a short name and remain distinct.

LSS may retain an existing room’s previous name. Open **Long Story Short → Room settings** to inspect it. REcombat preserves the room and its links.

The GM authorizes access. REcombat listens for LSS events, links sheets to tokens and requests initiative rolls, damage, healing, temporary HP, conditions and exhaustion changes. The GM client checks player permissions before forwarding a command. Only current, confirmed sheet snapshots update shared HP and AC.

The browser stores request IDs locally. After a reload or lost response, REcombat checks the receipt using the original ID before proceeding. This prevents a second damage command from being sent while the first is unconfirmed. On HTTP 429, it retries after `Retry-After` using the same ID. Automated tests simulate token exchange, the player code and LSS data.

## Import and linking

1. **Automatically add new characters** and **Show the code to players in this Owlbear room** are enabled for new connections. If upgrading an older room from 0.7.0, enable them manually. The GM’s browser stores these preferences per room. The shared code disappears if sharing stops or the connection is lost. It is excluded from the journal.
2. Automatic import runs in the background while the GM is connected. Use **Add all to REcombat** for manual import. This creates cards without placing images on the map. A card can already receive initiative, HP, temporary HP and AC. If the roster has no snapshot, REcombat requests one and displays dashes until the data arrives.
3. Right-click a token and choose **Link LSS character**. Search by name or ID. The last six ID characters distinguish duplicate names. Select the character and click **Link token**. This works for individual characters even before importing the group. If the token is already in combat, its card merges with the imported one.
4. To change tokens, unlink the old one in the same window and choose another. An imported character keeps the card and combat results. Removing the image from the map also leaves the imported character available for linking.

### Prepare a link from inventory

Click **From inventory** on an imported character and select an image in the [Owlbear asset picker](https://docs.owlbear.rodeo/extensions/apis/assets/). When the same GM drags that image onto the map, the background process links the token even if the panel is closed.

The SDK lets REcombat select images but provides no link field on existing assets. The GM’s browser stores the name and a hash of the exact image URL per Owlbear and LSS room pair. **Forget** stops future automatic linking while preserving the current token link. Use the context menu if images are duplicated, the URL changed, someone else placed the token or the token is already on the map.

## Sheets and initiative

**LSS sheet ↗** opens the [official sheet view](https://longstoryshort.app/doc/developers/embedding/) in an Owlbear window. A linked token also has an **LSS character sheet** menu item. Access depends on the domains LSS allows and your account’s permission to view the sheet. The sheet window does not receive the GM’s OAuth credentials.

- For an [initiative command](https://longstoryshort.app/doc/developers/character-api/reference/commands/), keep the sheet open with edit permission and support for `initiative.roll`. For linked tokens, click **Roll** after adding the token. Automatic rolls on add apply to local tokens.
- The result is `roll.record.total`. The sheet’s `snapshot.initiative` is a bonus displayed separately. Adding it to the result again would count it twice.
- A group roll uses a distinct request ID for each character. REcombat matches the receipt to the request and character, then deduplicates the receipt and [roll event](https://longstoryshort.app/doc/developers/character-api/reference/events/) by roll ID.
- For a regular LSS browser tab, enable message sharing. REcombat recognizes initiative from `meta.kind` (`initiative` or `initiative.roll`), `meta.statKey` (`initiative`) or an exact English or Russian initiative label. Explicitly private rolls, attacks, damage, saves, spells and unmarked d20 rolls leave the turn order unchanged.

## HP and AC

Edit maximum HP and base AC in LSS. Temporary AC is local to REcombat. When editing current HP, REcombat sends the difference from the value visible when you started editing as damage or healing. This preserves independent edits by other users. Damage consumes temporary HP first. To set the exact current HP regardless of temporary HP, use the sheet. The API offers no absolute current HP command. Current and temporary HP edits are saved separately.

REcombat validates snapshot fields independently. A missing or out-of-range HP or AC value appears as a dash on the token. Other valid values keep updating.

## Conditions and exhaustion

REcombat reads `snapshot.statuses` entries of kind `condition` and reads `snapshot.exhaustion` from 0 through 6 in the [character snapshot](https://longstoryshort.app/doc/developers/character-api/reference/characters/). Matching uses the character ID and condition code. An empty list clears linked conditions. A missing list preserves the previous values. Icons, custom effects and localized display names are excluded. Sources added before linking stay local, as does **Cursed**.

[Commands](https://longstoryshort.app/doc/developers/character-api/reference/commands/) require the `room:command` scope, the corresponding supported action and an open, editable sheet. After `condition.add`, `condition.remove` or `exhaustion.set`, the GM client checks a fresh snapshot. Zero clears exhaustion. A dependent condition marked `locked: true` stays until its cause is removed on the sheet.

The scene journal stores source names and timers. The first linked source adds the condition in LSS. Additional sources are tracked in REcombat. When the last linked source expires or is removed, REcombat asks the sheet to remove the condition. Stepping back a turn can restore an effect if time remains. Only the client advancing the turn initiates the change. Reloads and incoming events do not repeat it. The icon remains marked **Removal pending** until confirmation.

## Removing and restoring characters

- **Remove from combat** affects only the current scene’s roster. The token and sheet remain. Reopening the panel and importing the group skip the removed character. While the sheet is in the room, the GM can select it under **Long Story Short** and click **Return to combat**.
- A previously connected sheet missing from a complete roster pauses sync. The card keeps its token, stats, initiative and conditions. A missed event, disconnect or invalid roster alone does not pause it. The GM’s browser remembers known character IDs per connection.
- Commands stop during a pause. When the same ID returns with a fresh snapshot, sync resumes. A different ID with the same name is a separate character.
- **Make local** enables local HP, AC and initiative edits and protects the card from auto-import. **Reconnect** reads fresh sheet values. Local edits stay in REcombat.

## Checking a real room

1. As GM, open **Long Story Short → Connect LSS**. Keep the panel open, approve access and share the player code. **Reconnect room** reuses the saved LSS room ID. Denying consent preserves the previous binding.
2. Have each player join through the **Room** menu in a regular sheet tab and turn on message sharing.
3. Import the roster and inspect cards without tokens. Link one character from the context menu and another from inventory. Token details also accept a manual sheet link.
4. Compare HP, temporary HP and AC in two Owlbear clients. With the sheet open, check damage, healing and initiative. Verify that damage consumes temporary HP first.
5. Check a disconnected event stream, a closed sheet and simultaneous HP edits.
6. On a test character, add **Poisoned** for one round. Compare the GM and player markers, advance a round and step back. Change exhaustion on the sheet and verify that the local **Cursed** effect survives.

Manual public rolls during an event stream interruption are not replayed. After a reconnection warning, check initiative and enter it manually if needed. If a command’s outcome remains unknown, REcombat blocks a repeat of that action type for the character until the receipt resolves or the GM verifies the result on the sheet and confirms.
