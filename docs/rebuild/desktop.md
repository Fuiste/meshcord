# desktop experience

the desktop design starts with a conversation you recognize, with the radio that owns it named in the window. ordinary chat should take the eye from sender to message to reply. when a send looks wrong, one action should reveal exactly what the radio heard. the electron app and cli operate the same station and read the same evidence. [product requirements](prd.md) · [client contract](clients.md)

## the workspace

the current implementation also has fixture captures. compare [station chat](assets/station-chat.png), [the spectrum instrument](assets/station-spectrum.png) and [appearance settings](assets/station-appearance.png) with the proposed studies. the captured readings were injected into a loopback companion.

keep the sidebar’s channels, direct messages, rooms and boards. give the transcript more space by grouping the window into three persistent regions: destination bar, navigation list, and working view. a fourth region opens on request to inspect a station, a send attempt, or a chart reading.

![proposed meshcord chat layout with conversation navigation, a grouped transcript and inline send evidence](assets/chat-study.png)

```text
chat       network       map       all tools                 basecamp · connected
──────────────────────────────────────────────────────────────────────────────────
find a conversation       # trailhead                           search   details
                          ────────────────────────────────────────────────────────
channels                  juniper                                      16:40
  # trailhead             anyone at the footbridge?
  # public            2
                          lark                                         16:41
direct messages           at the bridge. take the left fork.
  @ lark              1
                          basecamp                                     16:45
rooms                     copy. we can see the lookout.
boards                    no repeats heard     re-send message     attempt 1 ▸
  trail register
                          ────────────────────────────────────────────────────────
                          attach     message #trailhead…                     send
```

the selected conversation has one title and one selector. author, text, and timing form a single reading column. group adjacent messages from the same sender within a short interval; start a new group after a date, unread divider, or reply boundary. keep individual message actions and timestamps keyboard-accessible. use a quiet gutter for counts and delivery evidence. reserve the strongest outline for keyboard focus.

use a locally available humanist sans for prose, system fallbacks, and tabular figures for timestamps and measurements. start at 16 px body text, a 1.5 line height and a roughly 70-character message measure in comfortable density. show radio metadata on demand. urgent status, failed actions, and the last known receipt stay visible at every density. the release screenshots provide the interaction baseline. [chat](https://github.com/Fuiste/meshcord/blob/095e5dfae136dc7344304ea06ed01290b0d5e0f3/docs/images/meshcord-workspace.png) · [board](https://github.com/Fuiste/meshcord/blob/095e5dfae136dc7344304ea06ed01290b0d5e0f3/docs/images/meshcord-board.png) · [map](https://github.com/Fuiste/meshcord/blob/095e5dfae136dc7344304ea06ed01290b0d5e0f3/docs/images/meshcord-map.png)

## first launch and everyday routes

on first launch, start or attach to the local station service. the first screen offers **connect a radio**, **explore offline**, and **import existing profile**. label the computer where devices are being discovered. show transport, device name and confirmation of radio identity before restoring that radio’s conversations. an unavailable service gets a **retry service connection** action. a working service with a missing companion gets **choose a radio**. closing the desktop leaves the station running; **stop station** is a separate explicit action showing any active operations.

| destination      | primary interaction                                                                                                                                                                 | evidence and recovery                                                                                                                                                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| chat             | select a conversation, type, send. keep the draft and scroll anchor when switching views. position new arrivals under the reader’s scroll anchor or show a **new messages** action. | show **listening for repeats**, **repeat heard**, **no repeats heard**, or **observation incomplete** on eligible channel sends. an explicit re-send adds an attempt under the same message. a dm can show a recipient acknowledgement.                                  |
| boards and media | open a saved host from the sidebar. the board view shows an index beside the selected thread. attach a photo or voice clip from a conversation.                                     | distinguish cached posts, index-only subjects and a host’s saved receipt. show announced, transferring, locally available and interrupted media with byte progress where known. explain missing radio2 capability at the attachment control.                             |
| network and map  | search contacts or repeaters, inspect a station, choose **show on map**, then **open in network** to return to the same identity.                                                   | display source and age beside the observation. unknown coordinates keep the contact in the directory. cached tiles and last-reported locations remain identifiable offline.                                                                                              |
| spectrum         | open from **network** or **all tools**; allow pinning. offer a channel trace by default and additional views according to capability.                                               | label units, sampling source, time span, and gaps. selecting a point opens its reading and time; pausing the plot freezes inspection while collection continues. give keyboard users the same readings in a table. [spectrum requirements](spectrum.md)                  |
| all tools        | searchable list grouped by task, with pinned tools first. direct paths to connection, diagnostics, settings, monitor, and incident remain keyboard-accessible.                      | each inherited meshcore destination has a named entry and a tested action. explain capability requirements where an action is unavailable. [feature checklist](https://github.com/Fuiste/meshcord/blob/095e5dfae136dc7344304ea06ed01290b0d5e0f3/docs/meshcord-parity.md) |

opening a view reads cached state. refreshing an index, pinging a station, or starting a scan that changes radio operation requires an explicit operator action. at startup and after a reconnect, render the snapshot first and apply subsequent changes in order. when the service connection drops, retain already displayed content with an age label and preserve drafts; disable transmit until the server confirms the connected radio and destination.

![proposed meshcord spectrum view illustrating the instrument layout with example readings](assets/spectrum-study.png)

## unread counts, notifications and navigation

- an expanded row shows its unread count and accessible name, for example “lark, one unread.” a collapsed group counts its eligible unread messages once. muted conversations follow the operator’s mute policy. styling distinguishes muted, selected and unread even in monochrome.
- advance the shared read mark only when a focused, visible conversation reaches the newest displayed message or the operator chooses **mark read**. scrolling back, looking at a notification, or running a cli watch keeps the mark in place. counts arrive with the server’s conversation summary.
- group desktop notifications per conversation and deduplicate by event id on reconnect. selecting a notification opens the correct radio identity and message. offer per-conversation mute and a local control for hiding content in system notifications.
- the jump control searches conversations, stations and tools. give all routes visible names. escape dismisses one transient surface and returns focus to the opener. search results, map-to-network jumps, and back navigation restore selection and scroll position.

## responsive behavior

at 1280 css px and above, start with a 248 px resizable list and a flexible work area. allow a 320 px inspector when there is room. at 1024 × 768, put the inspector over the work area and restore focus to the exact row when it closes. at 390 css px or high zoom, make list, detail and inspector successive views. give each a named **back** action. keep chat, network and map reachable, and the composer and re-send controls in the visible work area. long public keys wrap inside details and have a copy action.

```text
‹ conversations     # trailhead      ⋯
──────────────────────────────────────
juniper                         16:40
anyone at the footbridge?

basecamp                        16:45
copy. we can see the lookout.
no repeats heard    re-send message
──────────────────────────────────────
attach    message #trailhead…    send
```

## appearance and customization

![proposed appearance settings with system and three preset choices, type and spacing controls, and a live chat and chart preview](assets/appearance-study.png)

start with **system** appearance, which follows the os light or dark setting. provide three built-in presets with a preview showing an unread conversation, a focused control, a pending attempt and a chart. the ratios below cover primary text against its base surface; separately test secondary text, controls, status marks and selected rows.

| preset        | base surface            | primary text        | accent           | primary contrast |
| ------------- | ----------------------- | ------------------- | ---------------- | ---------------- |
| daylight      | warm paper `#faf7ee`    | dark pine `#24312a` | teal `#00675d`   | 12.7:1           |
| night         | blue charcoal `#111d22` | pale grey `#e5eeeb` | mint `#69d6c0`   | 14.5:1           |
| high contrast | near black `#080808`    | white `#ffffff`     | yellow `#ffd65c` | 20.0:1           |

implement named tokens for canvas, surface, text, muted text, divider, selection, focus, action, and status. chart traces and sequential heat scales have their own tokens and legends. pair important distinctions with shape, text or line pattern. a changed accent must preserve warning and delivery meanings. forced-color mode uses os colors for controls and focus.

**appearance** also offers font scale, comfortable or compact spacing, timestamps, reduced motion, sidebar width, collapsed groups and pinned tools. apply previews in place with **save**, **cancel**, and **restore defaults**. store appearance, layout and in-progress drafts locally per desktop profile, keyed by station and conversation where appropriate. synchronized read marks, operator mute rules and radio configuration belong to the server. switching a theme must preserve the draft, scroll anchor and unread state.

portable themes are versioned json with a display name and a bounded allowlist of color and typography tokens. validate types, supported version, size, and contrast before applying. import into a preview, explain any unusable text/background pair, and retain the previous theme on cancel or failure. export the appearance tokens only. palette files cannot load css, scripts, fonts, or remote assets.

## acceptance

| exercise                                                                                                                   | passing result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| follow a channel from the cli while the desktop is reading older messages; receive two messages and reconnect both clients | the scroll anchor holds; one group and row show the correct two unread messages. watch and reconnect produce zero extra notifications or transmissions. marking read on desktop updates the shared mark.                                                                                                                                                                                                                                                                                                                   |
| lose the radio after sending; open attempt details, reconnect, then try an eligible re-send                                | the first outcome matches server evidence, and retry remains available only for an eligible quiet attempt. a deliberate retry produces a second attempt under one local message.                                                                                                                                                                                                                                                                                                                                           |
| cross from chat to a cached board, network, map and back at 1280 px, 1024 px and 390 px using only the keyboard            | selected radio, draft and reading position survive. focus returns predictably. an unlocated station can still be inspected. every meshcore tool can be found.                                                                                                                                                                                                                                                                                                                                                              |
| import a valid theme, then an unsupported or illegible one; restart in offline mode and toggle os forced colors            | the valid choice persists with no network assets. the failed import leaves the saved choice intact. focus, unread state, map symbols and chart readings remain discernible.                                                                                                                                                                                                                                                                                                                                                |
| run the default presets at 200% zoom, with reduced motion and a screen reader                                              | text meets 4.5:1 for normal sizes; meaningful controls and chart marks meet 3:1. buttons have at least 24 × 24 css px targets, visible focus and accessible names. charts have textual readings. background traffic does not interrupt every spoken message. [contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) · [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) |

review the chat, board, map, spectrum, and appearance screens with deterministic example data in each preset. use screenshots for layout regressions, keyboard and assistive-technology runs for interaction, and the real server/cli fixture for shared state.
