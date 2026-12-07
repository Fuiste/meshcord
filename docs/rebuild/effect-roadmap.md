# meshcord’s effect and platform roadmap

**proposal for review · baseline `a5a037da`, three local commits after v2.1.0**

ship reliability fixes on windows first. then use an independently installed linux station and a cli on a second machine to prove the architecture works outside electron. those two milestones catch different assumptions, and each delivers something an operator can use.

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

## 4. give the desktop, cli and future clients one contract

define the method, path, parameter schemas, result, typed failures and authorization requirement for each endpoint together. derive dispatch, client decoding and openapi from that definition. migrate a vertical slice first: node history, a repeater command and its receipt. run existing v1 clients against the new station and the new client against a v2.1 station. use additive fields and capability discovery, and keep a captured v1 contract as a compatibility fixture.

move event consumption into the shared client. keep one subscription per station/profile, persist its cursor consistently with the local projection, and use event entity ids to refresh affected views. detect duplicates and cursor gaps. refresh the full snapshot on initial attach or replay expiry. a window closing cancels its subscription while an accepted station operation continues.

**ship when** chat, unread badges, muted channels, node views and search converge after disconnect, replay and cursor expiry. a single incoming message should update an open conversation without reopening the event stream or refreshing the whole sidebar. repeat the existing 100,000-message benchmark and 30-minute soak. record request count, bytes, queue depth and p95/p99 latency. retain the existing 100 ms p95 gates and compare with the recorded roughly 39 ms cached selection and 32 ms commit-to-frame baseline. [wire contract](clients.md) · [desktop measurements](station-desktop-measurements.md)

## 5. ship platforms in independently useful increments

1. **linux headless, then macos headless.** build an installable station and cli for an explicit os and architecture. start with tcp. exercise fresh install, upgrade, single ownership, service restart, permissions and cursor recovery on native ci runners. inventory native bindings and bundle the correct runtime for every advertised target. keep windows x64 packaging in the same matrix.
2. **usb, bluetooth and desktop.** isolate the current serial adapter and first-party windows bluetooth helper. change discovery to carry an opaque provider-specific handle, and verify the full meshcore public key on connection. accept existing windows mac-address descriptors during migration. implement bluez and corebluetooth adapters as each platform is qualified. add desktop packaging, signing or notarization as appropriate, terminal launchers and upgrade smoke tests. publish support by os, architecture and transport. qualify usb re-enumeration, bluetooth pairing, suspend/resume and independent peer reception on named hardware.
3. **credentials and permissions.** put windows dpapi and acl calls behind small adapters, with keychain on apple platforms and a secret-service adapter where available on linux. support a locked or unavailable vault through an explicit one-time login. remembered repeater and room passwords belong on the client by default. existing v2.1 stations can own room passwords for unattended rejoin. surface that existing behavior during upgrade: offer an explicit local migration, verify the client copy before retiring the station copy, and explain when unattended rejoin will end. treat any future unattended identity as separately provisioned. radio identity backups remain station-owned. normal profile exports exclude saved passwords.

**ship when** a clean machine can run the advertised combination without a development checkout. the windows client still reads its existing saved logins. headless installs work with a locked or absent desktop keyring, and copying a profile to another os prompts for credentials there. [current package](windows-package.md) · [bluetooth contract](../../src/shared/stationBluetooth.ts) · [room behavior](../../src/main/station/roomService.ts)

## 6. prove remote access with the cli, then build the phone client

retain same-user local attach as the default. add an opt-in encrypted remote endpoint with explicit enrollment, station identity verification, per-client credentials and revocation. start with read-only history and live events. next grant sending per radio. keep administration, secrets, and host filesystem operations separately authorized. remote profile transfer uses an explicit upload or download with a size limit. a client never needs the station’s discovery file or a path on its host.

**ship when** a cli on a second machine with no shared filesystem can pair, follow events, sleep, reconnect and recover its cursor. a revoked client loses access, including its existing stream. a read-only client cannot send. a lost reply to a permitted send recovers the same receipt. the phone can then use that contract for chat and node management. a phone hosting its own radio is a later milestone with separate background and hardware tests. [current local transport](../../src/main/station/localClient.ts)

## dependencies and rollout

- **keep** electron, react, sqlite, serialport, leaflet, codec2 wasm and the legacy leveldb reader. each has a defined job. retain dependency boundary tests and the codec’s source and license notices.
- **keep the independent station process.** move profile transfer out of the desktop’s cli subprocess into a shared client operation when migrating those endpoints. if donor parsing needs process isolation, retain a dedicated importer worker with a typed protocol. [current transfer bridge](../../src/main/ipc/station-profile-transfer.ts)
- **keep external handoffs explicit.** firmware programming and recovery use the official flasher. live tak networking needs a separate service. expose those as capability boundaries. native flashing, a tak gateway and hardware spectrum sweeps each warrant their own product and hardware qualification. [coverage matrix](station-coverage.md)
- **release in slices.** ship the disconnect, polling, broadcast and retry fixes as they pass. storage and contract changes follow behind compatibility tests. qualify each platform separately. keep the preceding windows build and a verified profile backup for upgrade rehearsals. before any incompatible schema migration, test restoration from the backup and disclose which post-upgrade activity an older binary can read. [recovery rehearsals](profile-migration.md)

the **first pull request** adds the two-dm disconnect fixture, exercises all three close paths, and fixes receive draining in the current session implementation. it can ship on its own.
