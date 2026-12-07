# contacts and direct messages

open **network → contacts**, choose the receiving radio and select a node. filter by name, public key, node type or inventory. **overview** shows the last advert and saved readings. **identity** shows the full public key. the inspector identifies which nodes are in the radio inventory and which are retained locally.

## favorites and readings

choose **add to favorites**, then open **network → favorites · watchlist**. use the pin beside a reading to show its latest value and receipt time on that node’s card. select the pinned value to open its history. favorites and pins belong to the selected radio and stay available after disconnect.

readings are grouped by source and sensor channel. two temperature sensors on the same node keep separate histories. change the display between metric and imperial when the readings support it. a measured zero appears as zero. a missing sensor field in a complete telemetry reply appears as a gap. a timeout preserves the last reading and its original time.

opening a node or chart reads the station database. to sample a sensor node, connect its companion and choose **request sensor readings** in **overview**. for a companion contact, the same control is under **identity**. the node must be in the connected radio’s inventory, and its firmware and sharing permissions determine what it returns. repeater requests have their own login and controls. [manage a repeater](station-repeaters.md)

```sh
meshcord node watchlist --radio <radio-key>
meshcord node observations <peer-key> --radio <radio-key>
meshcord node history <peer-key> <series-id> --radio <radio-key>
meshcord node pin <peer-key> <series-id> --radio <radio-key>
meshcord node unpin <peer-key> <series-id> --radio <radio-key>
meshcord contacts telemetry <peer-key> --radio <radio-key>
```

copy a `series_id` from `node observations`. history returns up to 500 samples in chronological order. `--since` and `--until` accept inclusive unix milliseconds. successful status and telemetry receipts saved by earlier station versions are included when available. `contacts telemetry` sends a radio request and returns an operation id.

## direct messages and permissions

to save a recently heard node, set the inventory filter to **heard locally**, select the node and choose **save to radio**. this action needs the connected receiving radio and a retained, signature-verified advert for the full peer key. meshcord imports that advert and checks the companion’s address book for the exact key before showing success. the monitoring window retains raw packets for up to one hour, subject to its packet limit.

```sh
meshcord contacts list --inventory heard --radio <radio-key>
meshcord contacts save <peer-key> --radio <radio-key>
```

connect a companion, then run `meshcord contacts list`. add `--radio <full-key>` when multiple radios are connected or to read a disconnected radio's cached directory. `--search` matches a name or public-key prefix. `--located` selects contacts with reported coordinates. a page contains a continuation token for `--after`.

```sh
meshcord contacts refresh --radio <radio-key>
meshcord contacts get <peer-key> --radio <radio-key>
meshcord contacts permission <peer-key> location allow --radio <radio-key> --expect <flags>
meshcord chat open-direct <peer-key> --radio <radio-key> --json
meshcord chat send <conversation-id> --radio <radio-key> --text "hello"
meshcord operation get <operation-id>
```

under **identity → contact permissions**, each grant controls one permission on that radio. the choices are basic telemetry, location, environment and remote cli access. location and environment grants take effect under the companion's telemetry sharing policy. granting remote cli allows this peer to issue supported commands to the companion.

the cli takes the current numeric `flags` from `contacts get` (0–255). the station checks the full contact key, changes one bit and reads the flags back. if the flags changed elsewhere, refresh and review the current state before trying again. [companion protocol implementation](https://github.com/meshcore-dev/MeshCore/blob/companion-v1.19.0/examples/companion_radio/MyMesh.cpp)

connecting or refreshing reads the companion's complete address book. a direct conversation belongs to one receiving radio and one full peer key. the station retains a frame that carries only a six-byte address prefix until one contact in that radio's verified inventory matches it. an ambiguous frame stays in the unresolved inbox. a later refresh can associate it with its original message id. signed room traffic retains the reported short author identifier.

`chat.open_direct`, `chat.send`, `chat.read` and `contacts.refresh` accept a command id for response recovery. querying history leaves the read position alone. before sending a dm the adapter checks the current address book in the same radio command reservation.

after the companion accepts a direct send, `awaiting_ack` means the station has a radio-issued receipt code and timeout. `acknowledged` records a matching receipt from that radio session. the operation includes the reported round-trip milliseconds. `ack_timeout` permits an explicit retry. a late receipt remains attached to the original attempt. a dropped connection or ambiguous code yields incomplete evidence. channel relay observations have their own states.

http clients use `GET /v1/contacts?radio=<key>` and `GET /v1/contacts/<peer-key>?radio=<key>`. mutations use `POST /v1/commands`. operation ids, history pages, unread counts and direct conversation ids are shared by the cli and desktop.

## network and offline map

to take a reported position into an offline mapping app, select the contact under **map** or **network** and choose **export waypoint (.gpx)**. choose a new file. the gpx 1.1 waypoint includes the selected name, latitude and longitude, plus the last advert time when available. the cli equivalent is `meshcord map export-point <contact-key> <new-file.gpx> --radio <receiver-key>`.

this file exchange works with retained data while the radio is disconnected. live cot streams, tak client certificates, remote relay and two-way chat from the earlier gateway need a separately qualified network service. [1.x gateway reference](https://github.com/Fuiste/meshcord/blob/095e5dfae136dc7344304ea06ed01290b0d5e0f3/docs/tak.md)

network lists all retained contacts for the selected radio, including stations with no position. map queries contacts within its current geographic bounds. select a marker or a row to inspect the full key, coordinates and last reported advert. arrow keys pan the focused map, the zoom buttons change scale, and **fit stations** frames all reported locations. the table, paging and chat actions work with the keyboard. disconnecting the radio leaves the cached directory available.

each map page shows up to 80 contacts. the footer advances to the next page in the same viewport. api clients can request `bbox=west,south,east,north`; a west value above east crosses the antimeridian. changing the viewport starts a new page sequence.

the packaged overview draws land, lakes, and place names offline. it follows the same longitude wrap as the station pins when a network crosses the date line. the geographic data comes from natural earth 1:10m, release 5.1.2. to regenerate it, run `node scripts/prepare-station-map.mjs <geojson-directory>` with its land, lakes, north america lake supplement, and simple populated places files. [source geometry](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson) · [public-domain terms](https://www.naturalearthdata.com/about/terms-of-use/)

## add a local map pack

open **map → add offline map pack** and select a raster `.mbtiles` file. the desktop copies it into the selected profile. the map shows the pack name and its supplied attribution. **view pack area** opens its published center when provided. toggle the pack to see the coastline underneath. missing tiles show the same coastline. these controls work without a connected radio and send no positions or tile requests to an external service.

each profile holds one pack. **replace map pack** validates the new file before replacing the previous copy. **remove local pack** removes the profile copy. keep the original file for a new computer or a restored profile. chat database exports exclude the map pack.

![standalone map showing an imported synthetic survey raster and retained fixture contact positions](assets/station-map-pack.png)

```sh
meshcord map install-pack ./region.mbtiles --profile field
meshcord map pack --profile field --json
meshcord map clear-pack --profile field
```

use a closed, checkpointed sqlite file up to 2 gib, with a physical `metadata` table and a coordinate index on `zoom_level`, `tile_column` and `tile_row`. the station desktop reads png and jpeg raster tiles, up to 512 kib and 1,024 pixels per side, at zooms 0 through 22. flat packs use a physical `tiles` table. normalized packs use physical `map` and `images` tables and an index on `images.tile_id`. meshcord queries those tables directly. vector tiles need conversion to raster before import. the viewer reads four local tiles at a time and releases image urls when cells leave the viewport. [mbtiles specification](https://github.com/mapbox/mbtiles-spec/blob/master/1.3/spec.md)
