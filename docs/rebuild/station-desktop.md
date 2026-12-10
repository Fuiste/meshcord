# use the station desktop

## open a profile

if you just unboxed your radio, [prepare it for your local mesh](../install.md#prepare-your-radio). keep the default local profile on first launch, or name one to keep a separate history. **open station** attaches to the running station for that profile or starts it on this computer. an empty profile opens **radios**. **explore offline** opens chat, and **import existing profile** opens the transfer screen. the next launch returns to your last profile. select the station name at the top right to switch profiles.

on windows, drag an empty part of the toolbar to move the window. minimize, maximize, snap and close use the windows caption controls.

the same profile name selects the same history in the desktop and cli. closing the desktop leaves the station available for the cli.

if the desktop says **station did not start**, open **meshcord station terminal** from start. run `meshcord serve --profile field`, using the profile name you entered in the window. a successful first start prints `station ready · profile field`. leave that terminal open and select **open station** in the desktop. if startup fails, the terminal shows the error from the station itself. [terminal walkthrough](station-preview.md)

## find a tool

chat, network and map are always available from the toolbar. open **all tools** with `ctrl+shift+k` (`cmd+shift+k` on macos). type a destination and press enter. search for **friends**, **contact cards**, **team roster**, **packet inspector**, **observed paths**, **station diagnostics** or **activity log** to open that view directly. escape dismisses the picker and returns focus to its button.

new profiles pin rooms, boards and spectrum. under **toolbar shortcuts**, choose the tools to pin on this profile. narrow windows keep the three primary destinations and the tool picker. your open conversation keeps its transcript position while you visit another view. `ctrl+k` opens message search. choose a receiver, enter a sender or phrase, then select a result to jump to the original message. [message search](assets/station-search.png)

## radios and repeaters

open **radios** to choose a companion, then use its companion, channels, or firmware tab. [radio settings](assets/station-radio-settings.png)

select a repeater in **network** to open its inspector. use its health and path controls to request a fresh reading or trace. the result belongs to the selected repeater and receiver.

## inspect or restart the station

open **spectrum** to inspect readings for the selected receiver. select a plotted observation to see its time, strength and source. [spectrum with a selected packet](assets/station-spectrum.png)

on wide windows, the traffic strip beside the station name shows the last minute of received packets. taller bars mean stronger signals. hover for the last and peak signal, or select the strip to open the packet inspector. `≥` marks a lower bound when one page of captures covers less than a minute. an em dash means a reading is unavailable.

**packet inspector** shows the captured bytes, path hashes and reported signal values for the selected receiver. **observed paths** counts adjacent hashes from those packets. **activity log** pages through station changes in commit order. the cli reads the same log with `meshcord monitor activity [--before <sequence>]`.

![captured packet details from a simulated meshcore companion](assets/station-monitor.png)

**station diagnostics** shows uptime, database version and retained record counts. **stop station…** previews pending operations before asking you to release this profile’s radios. **retry station connection** starts or reattaches to the local station after it stops. reconnect the companion in **radios** to resume reception.

![station diagnostics from a disposable profile](assets/station-diagnostics.png)

## connect a companion

if another app has the radio open, disconnect it there first. open **all tools → radios**, add the companion’s connection, then choose **connect** beside the saved device. the radio name, **connected** status and public key identify the radio in use.

- for usb, choose **find serial ports**. select the radio’s port, using the manufacturer or serial number when available, then **add usb companion**.
- for windows bluetooth, choose **scan for companions**. select the name and address. choose **pair companion** for a new device, finish the windows prompt, then **add bluetooth companion**.
- for tcp, enter the companion’s host and port.

## bring in existing data

![profile import preview with radio attribution and record counts](assets/station-profile.png)

1. close the source cascadia or meshcord app. in **profile**, choose **choose source folder** and select the folder containing `mesh-client.db`.
2. review the counts, radio identities and warnings. **cancel preview** returns to the profile. **import into** applies the reviewed capture to the named station.
3. check the added, unchanged and conflict counts. open **chat** for attributed history, or use **source archive** to inspect preserved rows by type. channels whose original key cannot be verified stay read-only. imported pending sends require operator action.
4. choose **export profile** to save a consistent sqlite snapshot to a new file. the receipt includes its size and sha-256 digest. keep this file somewhere private.

## use a room

![room membership, target key and current role](assets/station-rooms.png)

open **rooms** and choose the radio and room host. verify the full host public key. enter a password, or leave it blank for a host that grants guest access. **join room** waits for the host’s receipt. a rejected login leaves the password field empty; enter it again to retry.

the host grants read-only, read-and-write or administrator access. **open room chat** opens the shared transcript. you can keep a draft while reading as a guest. **leave room** ends the session. previously opened room history remains available offline. the desktop retains the operation id so its receipt can be checked after reopening the host.

the cli uses `room list`, `room login <host-key>`, `room leave <host-key>` and `room operation <operation-id>`. select the receiver with `--radio <radio-key>`. supply a password on standard input with `--password-stdin`. passwords do not enter the command journal.

choose **use once** to join without saving a password. **remember on this client** saves a successful login under your windows account for both the desktop and the cli. use `room login <host-key> --remember --password-stdin` to save, `room login <host-key> --saved` to join again, or `room forget-local <host-key>` to remove the client copy. one-time login remains available when protected storage is locked. [windows user data protection](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata)

choose **save on station for unattended rejoin** if the station should join the room when the client is closed. the cli equivalent adds `--unattended` to `--remember`. existing v2.1 station passwords keep that behavior on upgrade. **move station password to this client**, or `room migrate <host-key>`, verifies the protected client copy before disabling unattended rejoin. **leave room** ends the session and disables unattended rejoin. **forget station password**, or `room forget <host-key>`, disables unattended rejoin while keeping the current session open.

## use a board

open **boards**, choose the receiver, then enroll a known cc1 board host from that radio’s contacts. verify the host key and give the board a local name. open its discussions or bulletins to read cached pages. connect the radio to fetch more or send a post or reply. a saved receipt confirms that the host stored a write. if its outcome is uncertain, check the activity before retrying.

![cached discussions on a demonstration board](assets/station-boards.png)

## move around chat

![chat, channel list and composer in the night theme](assets/station-chat.png)

your messages use an accent-colored **you**. replies to your messages and mentions of your radio name have a highlighted edge and a text label. use `@name` or `@[name with spaces]` to mention someone. each chatter has a contour glyph. direct chats use the radio’s public key for the glyph. channel chat supplies only an advertised name, so two people using the same name share a glyph there.

live messages appear in the order your station receives or sends them. imported history appears above them. chat dates use the station’s local observation time when available. open message details to see the original sender time, even when a radio’s clock is wrong.

public https links can show a preview beneath the message. compatible image and gif links render there too. selecting the link or card opens it in your default browser. if a preview is unavailable, the link stays usable.

hop count appears beside messages when the receiver recorded it. under **appearance → message reception labels**, choose hop count, signal-to-noise ratio, signal strength, or times heard. these settings are saved per profile. a missing reading stays blank, and the heard count reflects captures that the station can match to that message.

hover over a message or tab to its actions to reply, react, copy text, or inspect delivery. replies keep their target while you compose. **send signal acknowledgement** sends the reception evidence saved for that message. open **send details → repeaters heard** to see the last hop on each captured repeat, grouped by attempt. a unique match in that radio’s contacts shows the repeater name. unknown and ambiguous hashes stay labeled, and older sends may have no retained path. [mentions and repeater details in a simulated conversation](assets/station-chatter.png)

in a channel, **scope** selects where the next message may flood. leave the field blank for the companion’s saved default, enter a region such as `#valley`, or select `unscoped`. the desktop remembers your choice for that conversation. the terminal uses `chat send <conversation> --text "check in" --scope "#valley"`. an explicit re-send retains the original message’s scope.

the station serializes the temporary scope, transmission and return to the radio default. if the connection drops during restoration, the next connection repairs the temporary override before accepting work. named regions require companion protocol v8 or newer. explicit unscoped sends require v12 or newer. firmware can still reject a supported command. [companion command implementation](https://github.com/meshcore-dev/MeshCore/blob/main/examples/companion_radio/MyMesh.cpp) · [scope recovery fixture](../../src/main/station/channelScope.integration.test.ts)

if other receivers in your area share channel traffic, connect an optional regional analyzer. dimmed chat rows show messages your radio has yet to hear. [set up an observation source](analyzer-observations.md#connect-a-source)

open **broadcasts** to edit recurring messages or send one saved slot now. [scheduled broadcasts](station-broadcasts.md)

use **search** or `ctrl+k` (`cmd+k` on macos) to search a radio’s retained messages. opening a match shows the message in context. **newest** returns to the live timeline. unread badges clear when the focused conversation reaches its latest message. after an outbound channel message hears no repeats, its delivery controls let you explicitly resend.

select **+** beside a radio’s **channels** heading to join a hashtag or private channel. to remove one, hover or keyboard-focus its sidebar row and choose the trash can beside the bell. the selected channel also shows the trash can in its row and header. check the channel and radio names in the confirmation. removing the channel frees its radio slot and keeps its messages as read-only history. the public slot and archived conversations have no trash can. [channel controls](assets/station-channel-sidebar.png)

use the paperclip beside the composer to open attachments. **check media radio** checks the route before you choose a photo or voice clip. closing the drawer preserves your message draft. [open attachment drawer](assets/station-chat-attachments.png)

**appearance** previews nine built-in palettes and a custom theme. choose **follow system** to track your operating system’s light or dark appearance. the sliders at the top right also let you change text size, spacing, timestamps and sidebar width. save the changes to this profile or cancel. [try the theme gallery](https://fuiste.github.io/meshcord/#themes) · [appearance editor](assets/station-appearance.png)

channels, direct messages and rooms each have a collapsible group for their radio. a collapsed badge includes unread messages beyond the currently loaded page. hover or keyboard-focus a conversation in the sidebar and select its bell to mute it. a crossed-out bell stays visible while muted. messages still arrive, but the channel makes no desktop alerts or sounds and contributes no unread badges. select the crossed-out bell to unmute and see the current unread count. the chat header and cli share this setting (`chat mute <id>` and `chat unmute <id>`).

desktop notifications are off initially. enable them in **profile → desktop notifications**. the default toast shows an unread count. enable previews to include the conversation and message text. clicking a notification opens that message in context. choose **newest messages** to return to the live timeline.

valid mecp drill reports stay silent while still appearing in chat and incidents. ordinary messages containing the text `d01` use your usual notification preferences.
