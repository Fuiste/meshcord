# meshcord

this branch builds a chat-first meshcore station with two local clients. the electron app and the cli share one radio connection, message history and send receipts. close the window and the station keeps receiving.

![the rebuilt meshcord chat with a conversation sidebar and per-message send evidence](docs/rebuild/assets/station-chat.png)

**[start with the rebuild wiki](docs/rebuild/index.md)** · [build the windows desktop and cli](docs/rebuild/windows-package.md) · [desktop onboarding](docs/rebuild/station-desktop.md) · [terminal onboarding](docs/rebuild/station-preview.md) · [feature coverage](docs/rebuild/station-coverage.md)

the [prd](docs/rebuild/prd.md), [desktop design](docs/rebuild/desktop.md) and [architecture](docs/rebuild/architecture.md) explain what belongs in each client, what runs headlessly and how to verify a change. the released 1.x preview has its own installer and instructions below.

## meshcord 1.x

meshcord is a desktop chat app for meshcore radios. open a channel, a direct message, or a radio board from the sidebar. switch to **network** to inspect a station or **map** to see where it last reported a position.

**[download the windows x64 preview](https://github.com/Fuiste/meshcord/releases/download/meshcord-v1.1.1-preview.1/meshcord-Setup-1.1.1.exe)** · [1.1.1 release notes and checksum](https://github.com/Fuiste/meshcord/releases/tag/meshcord-v1.1.1-preview.1) · [documentation](docs/index.md)

![a meshcord channel conversation with grouped messages, an unread direct message, and the re-send control](docs/images/meshcord-workspace.png)

## getting started

<!-- docs-site:install:start -->

1. run the [windows installer](https://github.com/Fuiste/meshcord/releases/download/meshcord-v1.1.1-preview.1/meshcord-Setup-1.1.1.exe) and open meshcord. the preview is unsigned. if you’re upgrading from the first preview, switch conversations to save your draft and quit meshcord before running the installer.
2. choose **open offline** to explore, or **choose a radio** to connect a meshcore companion. disconnect it from any other client, then select **usb serial**, **bluetooth**, or **tcp** in the connection panel.
3. once your channels and contacts load, open **chat** and pick a conversation from the sidebar.

**coming from cascadia?** close mesh client cascadia. on meshcord’s welcome screen, choose **import cascadia profile** and select the folder containing `mesh-client.db`. meshcord copies chat history, contacts, paths, boards, and drafts into its own profile. connect the original radio to see its device-specific history. passwords, connection targets, and scheduled transmissions stay in cascadia.

<!-- docs-site:install:end -->

## using meshcord

<!-- docs-site:features:start -->

### chat and radio tools

- **channels and dms.** open a channel to broadcast or select a contact for a direct message. if your own channel message shows **no repeats heard**, **re-send message** sends another copy. someone may already have received the first one.
- **radio boards.** choose **add board**, paste the host’s contact link, verify its full public key with the operator, then choose **check board**. when the index arrives, choose **add board** to save it to the sidebar. a **saved on** receipt confirms the host stored your post. [board guide](docs/meshcore.md#boards)
- **mediamesh.** send a photo or voice clip from chat with a compatible companion. a stock radio can see the announcement. check the transfer status to see whether the attachment reached your computer.
- **network and map.** use **network** to find contacts and repeaters, even when they have no known position. open **map** for stations with coordinates, or **all tools** for radio settings and diagnostics.

[meshcore operator guide](docs/meshcore.md) · [connection troubleshooting](docs/troubleshooting-meshcore.md)

| a cached board discussion                                                                                                    | station positions on the map                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| [![a meshcord radio board showing a thread and two replies](docs/images/meshcord-board.png)](docs/images/meshcord-board.png) | [![two example stations on meshcord’s seattle waterfront map](docs/images/meshcord-map.png)](docs/images/meshcord-map.png) |

the screenshots use example stations and messages. select a view for the full-size image. map data © [openstreetmap contributors](https://www.openstreetmap.org/copyright).

<!-- docs-site:features:end -->

<!-- docs-site:limitations:start -->

mediamesh requires a verified media-only radio2 route on the companion. even in a direct message, photo and voice payloads travel over radio2 without encryption.

<!-- docs-site:limitations:end -->

## building from source

use node 24 and the pnpm version pinned in `package.json`. from the repository root, run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

the [build guide](docs/meshcord-build.md) covers the native bluetooth helper, packaging, and desktop tests. the [architecture guide](docs/meshcord-architecture.md) explains how the electron app uses effect v4.

meshcord builds on [mesh client cascadia](https://github.com/Fuiste/mesh-client/tree/90939173) and [mesh client](https://github.com/Colorado-Mesh/mesh-client). [credits](docs/credits.md) · [gpl-3.0-or-later license](LICENSE) · [third-party licenses](docs/third-party-licenses.md)
