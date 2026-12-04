# meshcore operator guide

## quick start

1. open meshcord and choose **choose a radio**. if you use mesh client cascadia, close it first. to bring your history across, choose **import cascadia profile** in setup and select the folder containing `mesh-client.db` before connecting.
2. select your companion in **connection** and choose **connect**. wait for its channels and contacts to load.
3. open **chat** and pick a channel in the sidebar. type a short message and send it. to start a direct message, choose **contacts** in the sidebar and open a chat contact.
4. use **network** to look up stations, **map** to see reported positions, and **all tools** to find radio settings and diagnostics.

choose **open offline** in setup to read cached conversations and boards. when you have a radio ready, open **all tools → connection**.

## connect

| connection | what to select                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| usb serial | plug the companion in with a data cable. choose usb serial, connect, and select the port for that device. release the port in any other open client first. |
| bluetooth  | select the companion in meshcord. on windows, enter the radio’s pairing pin if prompted. disconnect any phone or desktop client currently using it.        |
| tcp/ip     | enter the companion’s host and tcp port, then connect. the usual port is `5000`.                                                                           |

choose a transport your companion firmware supports. mqtt is a separate broker connection for supported mesh traffic. boards, room login, and mediamesh transfers need a connected companion. [mqtt setup](letsmesh-mqtt-auth.md) · [connection troubleshooting](troubleshooting-meshcore.md)

## channels

choose the channel in the **chat** sidebar. use **all tools → radio** to add a channel or change its key. for a private channel, everyone needs the same key. a flood scope controls which repeaters forward a message. choose the default, unscoped, or a region beside the composer when your mesh uses regional routing.

keep your text within the composer’s single-packet limit. the status under your own channel message tells you what your radio heard:

- **repeat heard** means the radio heard a matching repeat. recipient delivery is still unknown.
- **no repeats heard** means the listening window finished quietly. to try again, choose **re-send message** on the original message with the same radio and channel key. someone who received the first attempt may see both.
- **observation incomplete** appears if the observation was interrupted, for example by a disconnect or another send. expand **attempt** to see the history for that message.

## direct messages

open a contact in **network → contacts** and choose the message action. return to the conversation from **direct messages** in the chat sidebar. a companion acknowledgement applies to that dm. channel repeat indicators apply to broadcasts. for a full radio contact table, use the [dm recovery steps](troubleshooting-meshcore.md#meshcore-dm-fails-with-radio-contact-table-full).

## boards

1. in the chat sidebar, open **boards → board directory → add board**. choose a radio contact or paste the operator’s contact link. verify the full public key with the operator.
2. choose **check board**. when the host returns its index, choose **add board**. for a host that offers only a numbered dm menu, choose **save for chat**.
3. open the board from the sidebar. choose **discussions** or **bulletins**, then **refresh index**. select a subject and fetch its thread or bulletin to read the full text. fetched posts stay available offline.
4. reply to a discussion, start a new thread, or post a bulletin. the counter includes the encoded radio request. **saved on** followed by the board’s name confirms the host stored the post. if the receipt times out, retry on the same board with the original text so the host can match the request.

## mediamesh

open a channel or dm and use the paperclip beside the composer. choose **photo**, **audio file**, or **record voice**. choose **stop and send** to finish a recording. **serve for** sets how long this copy is offered for fetching.

the attachment first appears in chat as **announced**. the recipient chooses **fetch over radio2**, or **resume fetch** after a partial transfer. **saved locally** means the file is ready to open on that computer.

the companion must support a transmit-capable radio2 media route. if the media controls are unavailable, open the paperclip, read the route status, and choose **check radio2** after reconnecting or correcting the radio settings. direct attachments use unencrypted radio2 packets.

## contacts

**network → contacts** opens the directory. search for a name or change the group filter to **all contacts** to include repeaters, rooms, and sensors. a station may come from a radio advert, an import, or mqtt. check the source and last-heard time before using a listing as evidence that your radio can reach it.

for a contact with a reported position, choose **show on map**. from its map detail, **open in network** returns to the contact. stations without coordinates stay searchable in the directory. [map layers and offline tiles](maps.md)

## repeaters

open **network → repeaters** to request status, sensors, neighbors, or a ping trace. wait for one request to finish before starting another, especially across several hops. a timeout can mean the remote station lacks a return path. [repeater troubleshooting](troubleshooting-meshcore.md#meshcore-trace-route-or-ping-trace-times-out) · [repeater reference](development/meshcore-repeaters.md)

## rooms (bbs)

open **network → room servers** and select a room. **continue read-only** works when the host allows guests. to post, log in with the room’s guest password from its operator. **remember password** enables automatic login on this computer. open **room details** to manage automatic login and sync.

return to a joined room from **rooms** in the chat sidebar. the companion must be connected to log in or receive new posts. [room troubleshooting](troubleshooting-meshcore.md#meshcore-room-server-login-posts-and-windows-10) · [room reference](development/meshcore-rooms.md)

## companion cli

open **all tools → radio** for local companion cli settings on supported firmware. remote cli also requires permission from the peer. a sensor contact can offer telemetry subscriptions when its firmware supports them. [companion cli reference](development/meshcore-companion-cli.md)

## security

use **all tools → security** to back up the connected companion’s identity before changing firmware or replacing the radio. [key backup and restore](key-backup-and-crypto.md) · [firmware guide](firmware.md)

## other tools

open **all tools** and search for the tool by name. [incident reporting and mecp](emcomm.md) · [tak gateway](tak.md) · [diagnostics](diagnostics.md) · [meshcore troubleshooting](troubleshooting-meshcore.md)
