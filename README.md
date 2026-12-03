# meshcord

meshcord is a chat-first desktop client for meshcore. channels, dms, joined rooms, and radio boards share a conversation sidebar. open **network** to inspect a station and **map** to find its reported position. **all tools** keeps the existing meshcore radio, monitoring, incident, and configuration panels within reach.

## getting started

<!-- docs-site:install:start -->

**[download meshcord 1.1.1 preview for windows x64](https://github.com/Fuiste/meshcord/releases/download/meshcord-v1.1.1-preview.1/meshcord-Setup-1.1.1.exe)** · [release notes and checksum](https://github.com/Fuiste/meshcord/releases/tag/meshcord-v1.1.1-preview.1)

run the installer, then launch meshcord. if you already use the first meshcord preview, switch conversations to save any open draft, then quit it before upgrading. the installer reuses your meshcord profile, including your imported history and board enrollments.

![meshcord channel chat, conversation sidebar, network navigation, and re-send control](docs/images/meshcord-workspace.png)

1. open meshcord. choose **open offline** to look around, or **choose a radio** to open the connection panel.
2. for a physical companion, disconnect it from any other client first. select the device under bluetooth, usb serial, or tcp and connect. leave the other application installed. meshcord keeps its own local profile.
3. choose a channel or contact in chat. drafts and history stay on this computer. for a board, use **add board**, verify the operator’s full public key, then check the host.

to bring over an existing cascadia profile, close the old client and choose **import cascadia profile** in setup before connecting your first radio. select the profile folder containing `mesh-client.db`. the importer reads meshcore history, contacts, recorded paths, enrolled boards, cached threads, pending board requests, and drafts. connection targets, passwords, and scheduled transmissions stay in the old profile.

<!-- docs-site:install:end -->

## radio behavior

<!-- docs-site:features:start -->

### chat and radio tools

- **channel retry** appears on your own eligible broadcast after a complete listening window with no matched repeat. each manual re-send creates a new attempt under the same local message. a receiver can hear both attempts. a radio disconnect or superseding send leaves the observation incomplete.
- **boards** use addressed cc1 dms to an enrolled host. the composer counts the full encoded request. a matching host receipt confirms storage, and a retry of an unresolved write keeps the original request id.
- **mediamesh** uses a compatible companion’s radio2 media-only routing for photo and voice payloads. stock companions can read the announcement. use the transfer state to distinguish an announced attachment from one saved on this computer.
- **network and map** keep stations with unknown coordinates in the directory. local radio observations, mqtt sightings, cached positions, and recipient acknowledgements carry different meanings.

[meshcore operator guide](docs/meshcore.md) · [meshcord architecture](docs/meshcord-architecture.md)

<!-- docs-site:features:end -->

<!-- docs-site:limitations:start -->

mediamesh payload transfers require a verified media-only radio2 route. direct attachments travel in unencrypted media packets. sharing a physical companion between desktop clients requires disconnecting the current owner.

<!-- docs-site:limitations:end -->

## building from source

install node 24 and the pnpm version pinned in `package.json`. from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

for a packaged build, stage the platform radio helper first. it supplies native bluetooth access. build it from the included rust source using the project’s sidecar staging script, or on windows x64 reuse the byte-identical helper from the documented v6.11.0 baseline. see the [build guide](docs/meshcord-build.md).

## development

new meshcord services use effect v4. keep typed failures at io boundaries, scope resource lifetimes, and exercise radio behavior with recorded frames and a controllable clock. the installed `effect/AGENTS.md` and `effect/ai-docs` contain the maintainers’ examples for the locked version. [effect source](https://github.com/Effect-TS/effect) · [meshcore operator guide](docs/meshcore.md) · [radio boards](CASCADIA.md)

meshcord derives from [mesh client cascadia](https://github.com/Fuiste/mesh-client/tree/90939173) and [mesh client](https://github.com/Colorado-Mesh/mesh-client). their authors and contributors are credited in [credits](docs/credits.md). meshcord is distributed under [gpl-3.0-or-later](LICENSE). bundled media codecs retain their own notices and corresponding source information.
