# contacts and direct messages

connect a companion, then run `meshcord contacts list`. add `--radio <full-key>` when multiple radios are connected or to read a disconnected radio's cached directory. `--search` matches a name or public-key prefix. `--located` selects contacts with reported coordinates. a page contains a continuation token for `--after`.

```sh
meshcord contacts refresh --radio <radio-key>
meshcord contacts get <peer-key> --radio <radio-key>
meshcord chat open-direct <peer-key> --radio <radio-key> --json
meshcord chat send <conversation-id> --radio <radio-key> --text "hello"
meshcord operation get <operation-id>
```

connecting or refreshing reads the companion's complete address book. a direct conversation belongs to one receiving radio and one full peer key. the station retains a frame that carries only a six-byte address prefix until one contact in that radio's verified inventory matches it. an ambiguous frame stays in the unresolved inbox. a later refresh can associate it with its original message id. signed room traffic retains the reported short author identifier.

`chat.open_direct`, `chat.send`, `chat.read` and `contacts.refresh` accept a command id for response recovery. querying history leaves the read position alone. before sending a dm the adapter checks the current address book in the same radio command reservation.

after the companion accepts a direct send, `awaiting_ack` means the station has a radio-issued receipt code and timeout. `acknowledged` records a matching receipt from that radio session. the operation includes the reported round-trip milliseconds. `ack_timeout` permits an explicit retry. a late receipt remains attached to the original attempt. a dropped connection or ambiguous code yields incomplete evidence. channel relay observations have their own states.

http clients use `GET /v1/contacts?radio=<key>` and `GET /v1/contacts/<peer-key>?radio=<key>`. mutations use `POST /v1/commands`. operation ids, history pages, unread counts and direct conversation ids are shared by the cli and desktop.

## network and offline map

network lists all retained contacts for the selected radio, including stations with no position. map queries contacts within its current geographic bounds. select a marker or a row to inspect the full key, coordinates and last reported advert. arrow keys pan the focused map, the zoom buttons change scale, and **fit stations** frames all reported locations. the table, paging and chat actions work with the keyboard. disconnecting the radio leaves the cached directory available.

each map page shows up to 80 contacts. the footer advances to the next page in the same viewport. api clients can request `bbox=west,south,east,north`; a west value above east crosses the antimeridian. changing the viewport starts a new page sequence.

the packaged overview draws land geometry locally with no external tile requests. its coastline comes from the public-domain natural earth 1:50m land dataset, release 5.1.2. rebuild the simplified asset with `node scripts/prepare-station-map.mjs <source.geojson>`. the original file's sha256 is `e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b`. [source geometry](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_land.geojson) · [natural earth terms](https://www.naturalearthdata.com/about/terms-of-use/)
