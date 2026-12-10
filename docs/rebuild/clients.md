# desktop and cli contract

the windows x64 release includes an electron desktop, the `meshcord` cli and a headless station. the station owns radio connections, writes chat history and records delivery evidence while either client is closed. the installer includes its own node runtime. [windows package](windows-package.md) · [server architecture](architecture.md)

## attach two clients

open **meshcord station terminal**. to start an unattended station in the foreground, run the following command and leave that terminal open. opening the desktop and selecting the same profile also starts the station when needed.

```powershell
meshcord serve --profile field
```

select `field` in the desktop. in a second terminal, check the station and its registered devices. commands in this section use the installed cli. when building from source, replace `meshcord` with `node dist-electron/station/meshcord.cjs`. [source setup and radio registration](station-preview.md)

```powershell
meshcord station status --profile field --json
meshcord radio list --profile field --json
meshcord chat list --profile field --limit 20 --json
meshcord chat watch --profile field --ndjson
```

a watch emits a checkpoint and then committed events. ctrl-c detaches that terminal, and the desktop can keep listening. two desktop launches can attach to one radio owner. the desktop previews pending operations before an explicit stop. `meshcord station stop --profile field` stops that station immediately and returns its stop receipt. [lifecycle fixture](../../e2e/station-launch.spec.ts)

### send and inspect a message

connect a test companion first. choose its full public key and a conversation id from `radio list` and `chat list`. the last block sends a real message through that radio. keep the generated command id until you receive its receipt.

```powershell
$radioKey = Read-Host 'connected radio public key'
$conversation = Read-Host 'destination conversation id'
meshcord chat history $conversation --profile field --limit 10 --json
```

```powershell
$commandId = [guid]::NewGuid().ToString()
$receipt = meshcord chat send $conversation --profile field --radio $radioKey --text 'at the footbridge' --command-id $commandId --json | ConvertFrom-Json
meshcord operation get $receipt.operation_id --profile field --json
```

if the response is lost, repeat the same send with the original id, radio, conversation and text. the station returns the original result. a deliberate resend is a separate `chat retry <message-id> --attempt <n>` command with a new command id. eligible states include a quiet channel listening window and a timed-out direct acknowledgement. a late repeat or acknowledgement stays with the original attempt. [send and retry fixture](../../src/main/station/cli.integration.test.ts) · [direct messages](station-contacts.md)

## commands in the current cli

run `meshcord --help` for the full grammar. below, replace angle-bracketed arguments with values returned by the station. use `--profile <name>` throughout when working outside the default profile. commands that require one radio can infer it when exactly one is connected. supply `--radio <full-key>` for an offline directory or an explicit destination.

| task                         | examples                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| register and connect         | `radio ports`, `radio add-serial <port>`, `radio add-tcp <host> <port>`, `radio bluetooth`, `radio pair-ble <address>`, `radio add-ble <address>`, `radio connect <device-id>`. [connections](station-preview.md)                                                                                                                                                                       |
| channel and direct chat      | `chat list`, `chat search <phrase>`, `chat history <conversation>`, `chat open-direct <peer-key>`, `chat read <conversation> --through <message>`, `chat mute <conversation>`. read queries leave the shared unread position alone. [chat and notifications](station-desktop.md)                                                                                                        |
| rooms                        | `room list`, `room login <host-key> --password-stdin`, `room operation <id>`, `room leave <host-key>`. the host supplies a fresh role per connection. [room login and saved credentials](station-desktop.md)                                                                                                                                                                            |
| boards                       | `board list`, `board enroll <host-key> --name <name>`, `board cache <host-key>`, `board fetch <host-key>`, `board reply <host-key> --entry <discussion-id> --text <post>`, `board activity <host-key>`. cache is local. fetch and reply use the radio. [board fixture](../../src/main/station/board.integration.test.ts)                                                                |
| mediamesh                    | `media route`, `media list <conversation>`, `media fetch <artifact>`, `media export <artifact> <new-file>`, `media publish <conversation> <portable-file>`. publish also accepts encoded voice or photo files with format-specific flags. [media guide](station-media.md)                                                                                                               |
| network, teams and maps      | `contacts list --located --radio <radio>`, `contacts get <peer-key> --radio <radio>`, `friend list`, `team roster`, `map export-point <peer-key> <new-file.gpx> --radio <radio>`, `map install-pack <local.mbtiles>`. cached reads, local packs and file exports can run without a radio transmission. [contacts and map](station-contacts.md) · [team directory](station-directory.md) |
| receiver and monitor         | `spectrum status`, `spectrum history --window 15m --json`, `spectrum watch --ndjson`, `monitor packets --limit 25`, `monitor paths`, `monitor activity`, `station diagnostics`. reported units and gaps carry through to the desktop. [receiver](spectrum.md)                                                                                                                           |
| incident desk and broadcasts | `incident compose 3 D01 --text "training at shelter"`, `incident list`, `incident show <id>`, `schedule list`, `schedule history <slot>`. compose produces an offline draft. scheduling uses explicit target and timer settings. [incidents](station-incidents.md) · [broadcasts](station-broadcasts.md)                                                                                |
| region routing               | `repeater regions <peer-key> --radio <radio>`, `chat send <conversation> --radio <radio> --text "at the footbridge" --scope "#valley"`. the first command asks a selected repeater which public regions it reports. the second applies the named region to one send. [regions and return paths](station-repeaters.md)                                                                   |
| settings and access          | `settings show --radio <radio>`, `channel list --radio <radio>`, `contacts permission <peer-key> telemetry allow --radio <radio> --expect <flags>`, `settings export-wifi <new-file> --radio <radio>`. use a private directory for credential export. [companion settings](station-radio-settings.md) · [per-contact permissions](station-contacts.md)                                  |
| firmware and recovery        | `firmware inspect <release-file>`, `firmware bootloader <info-file>`, `identity list`. file inspection works offline. see the guide before applying a saved identity or using the official flasher. [firmware](firmware-maintenance.md) · [identity recovery](radio-identity.md)                                                                                                        |
| profile transfer             | `profile preview <donor-folder>`, `profile apply <capture-id> --digest <digest>`, `profile archive --kind messages`, `profile export <new-filename>`. the preview and export take local paths. [migration and rollback](profile-migration.md)                                                                                                                                           |

## wire interface

the desktop main process and cli use authenticated http/json and server-sent events over a current-user named pipe on windows. the unix transport uses a user-owned socket directory. clients verify the station’s local tls identity before sending the discovery credential. the electron renderer calls a typed preload bridge. operator-selected local files, including map packs, stay on that client machine. the packaged windows release supplies local access for one operating-system user. a network listener, remotely provisioned clients and per-user roles are future work. [local transport](../../src/main/station/localClient.ts) · [product scope](prd.md)

the running station serves its [openapi 3.1 description](api/openapi.json) at `GET /v1/openapi.json` over that authenticated transport. the `x-command-results` table on `POST /v1/commands` maps each request’s `kind` to its success status and reply schema. the [wire fixtures](api/wire-fixtures.json) include a send, its acceptance, a snapshot, an error and both event types.

| route                           | observable behavior                                                                                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/snapshot`              | returns the api major version, receiver and device state, a page of conversation summaries and a committed cursor. history is paged separately.                                                                 |
| `POST /v1/commands`             | validates a typed, bounded command. chat send and retry return http 202 with an operation id, attempt and initial evidence. other command routes can return http 200 with a receipt for work still in progress. |
| `GET /v1/operations/{id}`       | reads chat send evidence. rooms, boards, repeaters and other domains have their own operation or activity views in the schema.                                                                                  |
| `GET /v1/events?after=<cursor>` | replays committed changes in cursor order, then follows new ones. a change identifies its entity and scope. a checkpoint can advance a radio-filtered reader past unrelated events.                             |

the durable command id belongs to the station profile. identical resubmission recovers a receipt. reusing an id with different arguments can return a conflict. after an interrupted radio handoff the station preserves uncertainty about delivery. relay observations, direct acknowledgements, board-host saved receipts and complete media files are distinct evidence.

if a reply is lost, reopen the desktop to review the pending action, or run `meshcord operation pending --profile field` for cli actions. checking a receipt sends nothing to the radio. a missing receipt or an unavailable station leaves the outcome uncertain. review the evidence before dismissing the reminder. `meshcord operation dismiss <command-id> --profile field` clears a cli reminder. submitting again with a fresh id starts a new attempt. the client journal stores identifiers only.

chat history returns the newest entries first. keep that order when paging and reverse it for a bottom-up chat view. `timestamp` is the original message time used by meshcore replies and reactions. `observed_at` is the local observation time in milliseconds. it can be null for older records or absent on an older station.

### replay and backpressure

treat cursors as opaque. resume a watch from the last applied id with `--after`, the `after` query parameter, or the http `Last-Event-ID` header. an expired cursor or one from another station generation returns `resync_required`; fetch a new snapshot and subscribe from its cursor. the cli reports the failure to a script. the desktop stores the first conversation page and its cursor in one indexeddb record per profile. a warm attach checks the station process identity and replay cursor. changes to known conversations refresh those summaries and the selected chat. a restarted station, an expired cursor, or a change outside the loaded page triggers a fresh snapshot.

each new stream marks changes committed before it attached with `replayed: true`. clients can catch up quietly and notify on later arrivals. when present, `previous_cursor` names the preceding frame visible to this subscription, including filtered checkpoints. a mismatch requires a new snapshot. v2.1 streams omit these optional fields.

the server reads up to 128 committed changes from sqlite at a time. a one-slot wake-up signal tells readers to check the log again. a subscriber blocked on a socket write has a ten-second drain timeout, and subscriptions release their resources when the client leaves. [event transport](../../src/main/station/http.ts) · [bounded replay](../../src/main/station/store.ts)

### script results

`--json` emits one machine-readable result. `--ndjson` emits one record per line for a stream. command ids and errors go to stderr. a zero exit code may mean the station accepted a radio operation. query its receipt for the outcome. the cli checks the major api version before a station request. [cli result mapping](../../src/main/station/cliExit.ts)

| exit | meaning                                            |
| ---: | -------------------------------------------------- |
|    0 | successful read, acceptance or normal completion   |
|    1 | internal failure or other unclassified local error |
|    2 | invalid arguments or input                         |
|    3 | access denied                                      |
|    4 | station or requested service unavailable           |
|    5 | conflict, busy, missing entity or expired cursor   |
|    6 | submitted command has an unknown outcome           |
|    7 | incompatible station api or unsupported capability |
|  130 | interrupted before a confirmed response            |

after changing a route or effect schema, run `pnpm exec vitest run src/main/station/openApi.test.ts --update` and inspect the generated json diff. the [live api test](../../src/main/station/openApi.integration.test.ts) checks fixture responses against the published schemas. [release checks](verification.md)
