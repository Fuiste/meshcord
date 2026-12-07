# meshcord’s effect and platform roadmap

**windows x64 implementation · baseline `a5a037da`, following v2.1.0**

this iteration targets windows x64. the installed electron desktop and cli share one local headless station. the first three slices fix failures an operator can encounter today. the last two give both clients one contract and put windows-specific behavior behind small effect services. exercise those boundaries on windows with the shipping clients and fixtures.

## where the implementation lives

| when something goes wrong                    | what meshcord does                                                                                                                                                                                                                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the radio disconnects during reception       | drains admitted frames within the closing session, records an incomplete drain at its deadline, and isolates receipts from the next session. [session fixtures](../../src/main/station/radioDrain.integration.test.ts)                                                                                           |
| a client loses a send response               | retains the action id locally. either client can check station evidence without another transmission. [client recovery](../../src/shared/stationIntent.ts) · [operator controls](clients.md)                                                                                                                     |
| a large import is interrupted                | resumes from a private capture. station reads expose published history while the store writes the next generation in batches. [import visibility and rollback](../../src/main/station/profilePublication.test.ts)                                                                                                |
| the desktop reconnects                       | resumes one cursor from its cached first page. the station process identity and replay window determine whether it needs a fresh snapshot. [packaged desktop regression](../../e2e/station-projection.spec.ts)                                                                                                   |
| a device or file has a host-specific address | bluetooth resolves an opaque handle through its provider. file pickers stay in the client and the authenticated connection carries the bytes. [bluetooth fixture](../../src/main/station/bluetoothProvider.integration.test.ts) · [transfer fixture](../../src/main/station/profileTransfer.integration.test.ts) |

the desktop and cli share the node-history, repeater-command and receipt definitions. existing v1 routes remain available while other domains migrate incrementally. [endpoint contracts](../../src/shared/stationNodeEndpoints.ts) · [v2.1 upgrade rehearsal](../../scripts/check-station-v21.mjs)

## windows acceptance

the final source passed formatting, lint, three typescript configurations, documentation link checks and 693 tests. five packaged desktop scenarios passed in an isolated run. one concurrent run timed out hovering a channel action while another desktop smoke test was active. the full isolated repeat used the same package. the extracted installer exercised the bundled cli, native bindings, voice codec and station lifecycle. the published v2.1 cli and the candidate interoperated in both directions. restoring the verified pre-upgrade backup in v2.1 recovered the original message identities and read position.

two release checks remain open. the default windows compositor missed the inbound frame gate here, including under background media. the software compositor passed all four 100 ms p95 gates. installer registration, upgrade and uninstall still need a clean github-hosted windows run. the local rehearsal extracted the installer and used disposable station and desktop profiles. [measurement results](station-desktop-measurements.md) · [hosted installer gate](../../scripts/check-station-windows-install.ps1)

## who owns what

| owner                 | responsibility                                                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| station               | one owner per physical radio, meshcore sessions, durable messages and receipts, schedules, sqlite writes, event replay and private radio identity material |
| shared client library | endpoint selection, typed requests and errors, pending command ids, receipt reconciliation and subscriptions by cursor                                     |
| desktop and cli       | user intent, local preferences and remembered operator logins. electron keeps the renderer sandboxed. react owns rendering and interaction.                |
| platform adapters     | device discovery, usb and bluetooth handles, paths, local transport permissions, protected storage and station startup                                     |

use effect v4 scopes for lifetimes, queues for admission, typed failures for decisions, and an injectable clock for polling and recovery. compose dependencies at the station or client entry point. run each cli invocation and each desktop client session in its own scope. adapt native callbacks and promises once at the boundary so cancellation reaches the underlying handle. keep byte parsing and projections as pure functions. keep the indexed sqlite worker, the meshcore wire behavior and the existing application entry points. [current architecture](architecture.md) · [station boundaries](../../src/architecture/stationBoundaries.test.ts)

## 1. make disconnect, polling and broadcast recovery dependable

ship three small fixes independently. each starts with the failure demonstrated in the audit.

| failure                                                           | implementation                                                                                                                                                                                                                                           | acceptance test                                                                                                                                                                                            |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| manual disconnect loses a dm already received from the companion  | give each connection one scope and a receive queue. on close, stop new sends and pulls, drain admitted messages and acknowledgements against the original session, then release its claim. bound the drain and record incomplete coverage if it expires. | hold the first of two writes. both messages commit exactly once on manual disconnect, unplug and orderly station shutdown. reconnecting the same radio cannot attach an old acknowledgement to a new send. |
| one recoverable stats error ends polling for the session          | handle transient failures inside the polling loop. record a gap, use bounded backoff and distinguish an explicitly unsupported command from a temporarily busy radio.                                                                                    | inject a rejected poll followed by a valid sample. the chart shows the gap, sampling resumes without reconnect, and disconnect cancels the poller.                                                         |
| a failed final database write leaves all later broadcasts blocked | make journal finalization idempotent. reconcile an unfinished run while the station is live, preserving each target’s recorded handoff and any unknown outcome.                                                                                          | inject a busy database just before and after handoff and at finalization. the next run can start after recovery, and recovery makes zero duplicate radio transmissions.                                    |

[radio session](../../src/main/station/meshcoreSession.ts) · [receiver sampling](../../src/main/station/instrumentCollector.ts) · [broadcast execution](../../src/main/station/scheduleService.ts)

## 2. make retries mean the same thing in every client

extract one command runner and use it first for radio connect and chat send. before submission, persist a minimal intent record scoped to station, profile, radio and user action. retain the command id through timeout, lost response and client restart. ask the station for the receipt on reconnect. after a confirmed terminal failure, an explicit retry creates a fresh attempt. if the station reports an unknown radio outcome, show that evidence and let the operator decide whether to send again. identical text entered twice can represent two intentional sends.

keep passwords and channel keys out of the intent journal. when a new authentication attempt needs a secret, the client reads its protected store or prompts the operator. apply the same receipt rules to boards and media while preserving protocol-specific request ids and delivery evidence.

**ship when** unplugging a companion, failing to connect, plugging it back in and clicking connect works. also drop a response after the station accepts a send, restart the requesting client, and recover the original receipt with exactly one radio handoff. run both cases through the cli and desktop. [current desktop intent handling](../../src/renderer/station/StationWorkspace.tsx) · [wire semantics](clients.md)

## 3. protect live reception while importing a profile

parse and validate the donor in staging. copy large datasets in bounded, resumable batches and publish the completed import atomically. preserve radio identity, message order, pending board ids and duplicate detection across retries. incoming writes get reserved capacity and short transactions. slow history reads, optional instruments and imports must have separate admission limits. record optional telemetry gaps and expose durable ingestion failures.

one related edge turned up during review: an archived board cache can exceed the client’s 2 mib response limit even when a page contains one row. add byte-bounded metadata pages and a streaming record reader. retain the existing v1 response for compatible callers during migration.

**ship when** a fixture imports a large profile while two clients browse, media arrives and the companion sends a numbered burst. match every admitted message and acknowledgement to durable storage. interrupt and resume the import, verify a single published result, and retrieve a record larger than 2 mib. imported historical sends generate zero radio traffic. [import transaction and archive](../../src/main/station/profileImportStore.ts) · [worker admission](../../src/main/station/storeWorker.ts)

## 4. give the desktop and cli one contract

define the method, path, parameter schemas, result, typed failures and authorization requirement for each endpoint together. derive dispatch, client decoding and openapi from that definition. migrate a vertical slice first: node history, a repeater command and its receipt. run existing v1 clients against the new station and the new client against a v2.1 station. use additive fields and capability discovery, and keep a captured v1 contract as a compatibility fixture.

move event consumption into the shared client. keep one subscription per station/profile, persist its cursor consistently with the local projection, and use event entity ids to refresh affected views. detect duplicates and cursor gaps. refresh the full snapshot on initial attach or replay expiry. a window closing cancels its subscription while an accepted station operation continues.

**ship when** chat, unread badges, muted channels, node views and search converge after disconnect, replay and cursor expiry. a single incoming message should update an open conversation without reopening the event stream or refreshing the whole sidebar. repeat the existing 100,000-message benchmark and 30-minute soak. record request count, bytes, queue depth and p95/p99 latency. retain the existing 100 ms p95 gates and compare with the recorded roughly 39 ms cached selection and 32 ms commit-to-frame baseline. [wire contract](clients.md) · [desktop measurements](station-desktop-measurements.md)

## 5. isolate the windows dependencies the app uses today

- **device discovery.** keep serialport and the first-party windows bluetooth helper in the transport adapters. add a capability for discovery by provider id and opaque device handle. preserve the v1 address format for older clients and open existing saved descriptors. verify the companion’s full meshcore public key on connect. a fixture provider with a non-mac handle catches address assumptions.
- **station attach and file transfer.** resolve discovery files, local permissions and process startup at the windows entry point. preserve authenticated same-user attach over pinned tls and pass the resolved transport to the shared client. for profile transfers, clients select files and exchange bounded streams with the station. keep current cli path arguments as client inputs. use a fixture that gives the station no access to the client’s files and exercises both import and export.
- **saved credentials.** isolate windows protected storage and file permissions. the desktop’s existing repeater logins must survive upgrade. a locked or unavailable vault allows an explicit one-time login. give operators using station-saved room passwords for unattended rejoin the option to keep that behavior or migrate locally. verify the client copy before retiring a station copy and explain the effect on unattended rejoin before migration. private radio identity backups stay station-owned. normal profile exports exclude saved passwords.

**ship when** the windows installer passes a fresh-install and v2.1 upgrade rehearsal. the packaged desktop and cli attach to one station, closing either client leaves the other usable, and replay catches up on reconnect. run the same contract fixtures with injected discovery, transport and credential storage on windows. extend the existing dependency checks to catch electron imports, windows helper calls and host-path discovery leaking into shared client or domain code. [current package](windows-package.md) · [bluetooth contract](../../src/shared/stationBluetooth.ts) · [room behavior](../../src/main/station/roomService.ts) · [local transport](../../src/main/station/localClient.ts)

## follow-up projects after this iteration

- **native ports.** linux headless over tcp is the proposed first port. macos, native bluetooth and keyring providers, os-specific packaging, signing, ci and hardware qualification belong to the port that needs them. claim support only after testing that combination on its target.
- **remote access.** enabling a network listener is a separate delivery decision, even for a windows cli. it needs encrypted transport, station identity verification, enrollment, per-client permissions and revocation of active streams. the current iteration prepares versioned requests, receipts, replay and file transfer locally.
- **additional clients.** browser and phone interfaces can consume the shared contract later. a phone hosting its own radio also needs background and hardware qualification.

## try a candidate alongside an installed copy

from the repository root in powershell, point the candidate at its own station, client storage and electron profile. the sql database in this iteration upgrades to version 29 when opened. use a disposable profile or a copy of a verified backup for testing. [rollback and backups](profile-migration.md#backup-and-rollback)

```powershell
$trial = Join-Path $env:LOCALAPPDATA 'meshcord-candidate'
$env:MESHCORD_STATION_HOME = Join-Path $trial 'stations'
$env:MESHCORD_CLIENT_HOME = Join-Path $trial 'client'
& '.\release\effect-iteration-fixture\win-unpacked\meshcord-station.exe' "--user-data-dir=$trial\desktop"
```

the portable cli uses the same station and client directories when launched from that powershell session.

## dependencies and rollout

- **keep** electron, react, sqlite, serialport, leaflet, codec2 wasm and the legacy leveldb reader. each has a defined job. retain dependency boundary tests and the codec’s source and license notices.
- **keep the independent station process.** move profile transfer out of the desktop’s cli subprocess into a shared client operation when migrating those endpoints. if donor parsing needs process isolation, retain a dedicated importer worker with a typed protocol. [current transfer bridge](../../src/main/ipc/station-profile-transfer.ts)
- **keep external handoffs explicit.** firmware programming and recovery use the official flasher. live tak networking needs a separate service. expose those as capability boundaries. native flashing, a tak gateway and hardware spectrum sweeps each warrant their own product and hardware qualification. [coverage matrix](station-coverage.md)
- **release in slices.** ship the disconnect, polling, broadcast and retry fixes as they pass. storage and contract changes follow behind compatibility tests. the packaged windows checks close this iteration. keep the preceding windows build and a verified profile backup for upgrade rehearsals. before any incompatible schema migration, test restoration from the backup and disclose which post-upgrade activity an older binary can read. [recovery rehearsals](profile-migration.md)

the disconnect fixture, receive drain, polling recovery and broadcast recovery are independently reviewable commits. the windows acceptance record accompanies the desktop measurements.
