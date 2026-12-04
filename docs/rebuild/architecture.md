# server and application architecture

the station is a headless node process. it runs on the host that can open the usb device, reach the bluetooth adapter, or connect to the tcp companion. install that process alongside electron and the cli. the desktop starts or attaches to the local station during onboarding. `meshcord serve` runs it without a window. one operator can use both clients at once.

```mermaid
flowchart LR
    gui["electron renderer"] --> bridge["isolated desktop bridge"]
    bridge --> api["versioned local api"]
    cli["meshcord cli"] --> api
    api --> server["effect station runtime"]
    server --> writer["sqlite worker and change log"]
    server --> blobs["attachment files"]
    server --> session["scoped companion session"]
    session --> device["usb, bluetooth or tcp"]
```

## the boundary to move

on the starting revision the meshcord shell renders its own workspace. its companion layer returns an sdk connection to a 10,974-line react runtime. usb selection needs chromium, tcp bytes cross preload, and bluetooth uses a native helper. the sidebar recomputes unread counts and peers from the loaded message list. chat already virtualizes the timeline. extracting server ownership and bounding data movement are the first changes to measure. [companion service](../../src/renderer/runtime/meshcordCompanion.ts) · [existing runtime](../../src/renderer/runtime/useMeshcoreRuntime.ts) · [transports](../../src/renderer/lib/protocols/meshcore/MeshCoreTransport.ts) · [sidebar](../../src/renderer/meshcord/useSidebarInbox.ts) · [timeline](../../src/renderer/components/ChatPanel.tsx)

## code ownership

the table describes responsibilities. today, the wire types live in `src/shared`, and the headless services, meshcore driver and platform adapters live together in `src/main/station`. the desktop renderer lives in `src/renderer/station`. follow the [maintainer guide](maintaining.md) to find the implementation and the [import checks](../../src/architecture/stationBoundaries.test.ts) to see which dependencies each process may load.

| proposed package    | owns                                                                                                                   | dependency rule                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `domain`            | ids, capabilities, attempt transitions, board receipt matching, media states, pure packet transformations              | pure typescript and effect schema. no electron, os handles or storage          |
| `contract`          | versioned requests, results, errors, change records and compatibility fixtures                                         | imports domain wire types. exposes a language-neutral contract                 |
| `station`           | application services, radio scheduling, durable operations, database projections, stats collection, attachment storage | knows the contracts and driver/storage interfaces. runs without a display      |
| `meshcore`          | companion framing, command/reply correlation, unsolicited observations, cc1 and radio2 extensions                      | owns meshcore-specific semantics. no generic “delivered” flag across protocols |
| `platform-node`     | serial and tcp transports, minimal bluetooth helper, profile lock, filesystem, credentials and clocks                  | os-specific adapters can be replaced by fixture layers                         |
| `desktop` and `cli` | window and terminal presentation, respectively, plus a shared client library                                           | call the public station contract. neither opens the station database or radio  |

enforce these import directions in ci. build the headless distribution without electron, the inherited runtime, other protocol shells or desktop-only sidecars. build and stage any required native helper from declared sources in meshcord’s own release pipeline. bundle a compatible node runtime and required native binaries so a fresh installation works without developer tools. keep the existing notices and provenance for source, dependencies and codecs carried forward.

## effect v4 in practice

assemble services with `Context.Service` and `Layer` at process startup. the station owns the runtime. each physical connection acquires its handles, receive loop, timers and transfer fibers in a child scope. each client connection owns only its queries and subscriptions. finalizers release ports and cancel polling when the radio disconnects. a client closing its window leaves accepted station work running. durations and retry windows use an injectable clock. use typed errors for expected outcomes and attach operation ids to traces, excluding keys, message bodies and attachment content.

keep schemas and fixtures under meshcord version control. effect's http-api implementation can change behind the v1 wire contract. keep allocation-sensitive byte parsing pure. trace meaningful commands and batches. versions and code examples come from the installed lock, including `node_modules/effect/AGENTS.md` and `ai-docs`. [pinned versions](../../package.json) · [effect maintainers](https://github.com/Effect-TS/effect) · [client contract](clients.md)

## radio ownership and scheduling

profiles in one station home share an ownership directory. connection first claims its transport endpoint, then the full identity reported during the handshake. each claim is a sqlite write lock held for that connection’s lifetime. another station process can acquire a released claim after a normal disconnect or a crash. claim files contain no chat or radio keys. [two-process recovery fixture](../../src/main/station/radioClaims.integration.test.ts)

- acquire one os/profile lock per server and an exclusive device handle per companion. after opening, verify the full radio key against the requested identity before releasing queued work. increment a connection generation after reconnect to reject stale callbacks.
- provide server-side enumeration, stable device descriptions, pairing challenges, explicit disconnect, and cancellation. usb needs a native headless transport. the existing bluetooth helper can bridge the migration behind a narrow adapter; qualify a minimal replacement against the same hardware. opening the ui never opens a second radio handle.
- use one writer per device. serialize commands that expect indistinguishable replies; continue dispatching asynchronous frames while a board awaits a host receipt. send media in bounded bursts with room for chat and control traffic. suspend polling around exclusive maintenance. apply queue bounds; expose saturation and mark an interrupted observation incomplete.
- check board enrollment by full host key, verify radio2 media routing before payload transfer, and preserve the dm media privacy notice. keep relay observation, companion acceptance, recipient acknowledgement and host storage receipt distinct. [companion protocol](https://docs.meshcore.io/companion_protocol/) · [station command lane](../../src/main/station/meshcoreByteLink.ts) · [station media driver](../../src/main/station/meshcoreMedia.ts)

## durable state and data flow

store sqlite on the station host using wal and a database worker. keep the existing single-writer discipline for the new schema. index conversation messages by radio identity, destination identity and local sequence. a channel identity includes its key fingerprint. use a contact’s full public key for dms and a board’s full host key for cc1 operations. visibility of shared-channel history is an explicit rule; private records retain their receiving identity. [sqlite wal](https://www.sqlite.org/wal.html) · [existing history ownership fixture](../../e2e/meshcord-history-owner.spec.ts)

1. decode and timestamp an incoming frame. retain the source and reception evidence. validate at the trust boundary before changing application state.
2. commit the message, conversation summary, unread delta and change sequence in one transaction. publish the change only after commit. replayable changes have a bounded retention period; snapshots and durable messages outlive that period.
3. serve indexed timeline pages, sidebar summaries and map viewport queries. keep attachment bytes in files, stream them through size-limited readers, and publish metadata after the file is safely stored. clean up unreferenced staging files after a crash.
4. isolate lossy live telemetry from durable messages. aggregate stats into bounded time buckets. a slow subscriber may skip intermediate display samples with a visible gap and cursor recovery. it cannot block the radio loop. [spectrum storage and evidence](spectrum.md)

on an outgoing request, persist the operation id before radio handoff. local idempotency cannot establish over-the-air delivery. if the process fails during handoff, preserve the ambiguous result. an operator retry creates a new attempt against the expected prior version. board retries retain their original cc1 request id. on shutdown, stop accepting new mutations, finish or record in-flight work, close transports, flush durable writes and release the profile lock last.

## deployment and later connections

use a per-user named pipe on windows and a restricted unix-domain socket on unix. verify endpoint ownership, authenticate the local client, keep credentials out of the renderer, and allow only typed preload actions. two launches racing to start the service converge on one verified endpoint. “close window” and “stop station” are separate actions. losing a client connection, losing the radio, and losing internet each produce a distinct status. [node local ipc](https://nodejs.org/api/net.html#ipc-support) · [electron process model](https://www.electronjs.org/docs/latest/tutorial/process-model)

later, expose the same contract over opt-in authenticated https. add host identity verification, revocable credentials, independent read/transmit/admin grants, subscription filtering and access logging before enabling network listening. hardware selection belongs to the server host. remote attachment uploads carry bytes; a remote client cannot supply a server filesystem path. additional clients can use the published schemas and compatibility tests.

## migration and rollout

| slice                     | build                                                                                                                                                                                                                               | promotion evidence                                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · headless station      | implement the local contract and one tcp companion. persist one channel and its operations. deliver a minimal cli and a desktop route.                                                                                              | close both clients, receive a fixture frame, reopen, compare history. race two intentional retries.                                               |
| 2 · desktop and transport | move chat, unread summaries and drafts to their designated owners; add headless usb/ble and explicit pairing.                                                                                                                       | replay old/new decoders on the same bytes with a single transmitting implementation. pass real cable, pairing, sleep and identity-switch cases.   |
| 3 · meshcore parity       | migrate rooms, boards, media, network, map, maintenance, monitoring and remaining tools. build the new theme system and instrument.                                                                                                 | exercise every [existing destination](../meshcord-parity.md), including failure cases and timing limits, through the appropriate shipping client. |
| 4 · profile cutover       | quiesce the old owner, snapshot the source with its sqlite journal and renderer-stored preferences, and import into a separate profile. verify identity-scoped drafts, reads, channel fingerprints, board requests and receipt ids. | compare counts and sampled records, repeat the import without duplicates, and test rollback. never replay a possibly sent packet on takeover.     |

keep the original profile available. rollback releases the new server’s handle before reconnecting the old app. writes made after cutover stay in the new profile; expose export/reconciliation before allowing an operator to assume the old copy is current. remove the inherited sdk and application paths only after replay and physical parity evidence covers their replacement. [release verification](verification.md)
