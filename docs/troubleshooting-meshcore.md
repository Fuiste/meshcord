# meshcore troubleshooting

start with the symptom you see. **all tools → connection** shows which companion meshcord is using. reconnect the same radio before retrying a send or checking a board.

<a id="meshcore-cannot-connect-via-bluetooth-usb-or-http"></a>

## the companion will not connect

| symptom                                | what to try                                                                                                                                                                                                      |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the usb port is missing or busy        | disconnect the radio in cascadia or any serial monitor. use a usb data cable. if several ports are listed, unplug the companion, refresh the list, then reconnect it and select the port that reappears.         |
| bluetooth cannot find the companion    | disconnect the phone or other app using it. select the companion in meshcord and enter its pairing pin if prompted. if windows remembers an old bond, try **remove & re-pair device** in the connection panel.   |
| the network companion will not connect | select **tcp/ip**, enter the companion’s reachable address and its tcp port (usually `5000`), then connect. use the meshcore companion service address. a device’s web configuration page is a separate service. |
| the connection stopped after sleep     | use **disconnect**, then **connect**. if usb stays frozen, quit meshcord, reconnect the cable, reopen meshcord, and select the port again.                                                                       |

the companion firmware must support the chosen transport. [usb serial detection](troubleshooting.md#serial-port-not-detected) · [bluetooth troubleshooting](troubleshooting.md#bluetooth-ble)

## no re-send button on a channel message

expand **attempt** below your own message. **listening for repeats** means the radio is still observing. a completed **no repeats heard** attempt qualifies for manual re-send if no earlier attempt has a heard repeat. reconnect the original radio and keep the original channel key. if you archived the conversation, unarchive it first.

**observation incomplete** means the app lost part of the listening window. **repeat heard** means the radio heard a matching relay. in either case meshcord has no quiet attempt eligible for that button. [channel retry](meshcore.md#channels)

## a board is waiting for a reply

in **chat → boards → board directory**, confirm the host’s full public key with its operator. the host must be able to reach your radio to return its index or receipt. ask the operator whether the board is online and has your contact. for a numbered dm menu, choose **save for chat**. if a post is awaiting confirmation, retry the original request on the same board. [board setup](meshcore.md#boards)

## a photo or voice clip stays announced

open the attachment and choose **fetch over radio2** while the serving peer and your compatible companion are reachable. choose **resume fetch** if some packets have already arrived. if the paperclip shows a routing error, reconnect the companion and choose **check radio2**. eligible firmware must report a transmit-capable radio2, `tx.media radio2`, and `radio2.cross off`. ordinary chat can work with a radio that lacks these media commands. [mediamesh](meshcore.md#mediamesh)

## meshcore tcp connect stuck or reconnect loop on openhop

check the tcp host and port in **connection**. close other clients using that endpoint, then disconnect and reconnect once. wait for the contacts list to populate. if the server repeatedly drops the connection during the contact download, include the companion software version and the time of the disconnect in your report.

## meshcore tcp / pymc: initial connect msgwaiting drain slow or paused

**fetching queued messages** means the app is reading the companion’s backlog. repeater requests can delay that work. let the current radio operation finish, then use **sync now** in the status bar if messages remain queued.

## meshcore: dm fails with radio contact table full

the recipient must fit in the companion’s contact table. open **all tools → radio** and use contact management to offload unused contacts. offloaded records stay in meshcord’s local directory. retry the dm after a slot is free. [contacts](meshcore.md#contacts)

## meshcore contact delete and sticky rooms badge

deleting a room contact also removes its saved room posts from this computer. a contact still held on the radio can return the next time contacts sync. to read pending posts without deleting history, open the specific room from the chat sidebar.

## meshcore contact age prune and favorites

favorite a contact you want to keep through age-based pruning. rooms with saved posts also receive protection from automatic contact pruning. review **retention & limits** before changing message limits or clearing contacts. the stored-message cap applies separately to channel/direct messages and room posts.

## meshcore: ui slow or frozen with large repeater lists (usb serial)

look up a single station under **network → contacts**. wait for a status, neighbors, or trace request to finish before starting another. use **load more** for the next page of neighbors. if the entire app is stuck, quit it fully, reconnect the cable, and reopen it.

## meshcore reply misquote / duplicate chat messages

standard companion replies carry a display name without a unique parent message. a reply to an older post can therefore appear under a newer one. people may also see the same broadcast twice after a manual re-send. check the attempt history and the message’s reception source when investigating duplicates. [wire formats and optional keyed replies](meshcore-meshtastic-parity.md#meshcore-emoji-reactions-tapbacks)

## meshcore: "get telemetry" returns timeout

the peer may lack a sensor or a return path. confirm the station supports telemetry and is reachable before trying again.

## meshcore: "get neighbors" button not visible

open the detail for a **repeater** contact. the neighbors query is available for that contact type. for a partial list, use **load more**.

## meshcore: status / sensors / neighbors toast when disconnected

these actions query a station over the radio. reconnect the companion in **all tools → connection** and retry.

## meshcore: room server login, posts, and windows 10

- **login rejected.** ask the room operator for the guest password. **continue read-only** works when the host permits anonymous reading. posting requires a login with write access.
- **the password changed.** in **rooms**, use **saved passwords** to stop automatic login or forget the old password, then log in again.
- **old posts are missing.** room hosts keep a limited backlog. stay connected and logged in to receive new posts. open **room details** to enable **auto-sync**. confirm that you and the sender opened the same room if a new post is missing.
- **a room shows unread posts.** open it under **rooms** in the chat sidebar. each room has its own unread count, which also contributes to the chat navigation total.

[room setup](meshcore.md#rooms-bbs) · [room protocol and diagnostics](development/meshcore-rooms.md)

## meshcore: trace route or ping trace times out

a station you hear may have no route back to you. wait for contact and path updates. when possible, exchange contact details with the remote operator. request one trace at a time and let it finish before starting another. repeater status and telemetry share the radio with trace requests. [repeater routing reference](development/meshcore-repeaters.md)

for support, include the meshcord version, companion model and firmware, transport, exact error, and what you tried. [diagnostics](diagnostics.md) · [archived protocol traces and upstream support notes](https://github.com/Fuiste/meshcord/blob/meshcord-v1.1.1-preview.1/docs/troubleshooting-meshcore.md)
