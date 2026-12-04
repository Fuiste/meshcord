# meshcord rebuild · product requirements

**status** · implementation on the rebuild branch. “v1” means the first client/server release. use the [coverage matrix](station-coverage.md) for what you can exercise today and the [release record](verification.md) for qualification. the public 1.1.1 preview has its own [operator guide](../meshcore.md).

## the product

plug a meshcore companion into a computer and leave it receiving. chat in the electron app, inspect the same station from the terminal, close both clients for lunch, and return to the history the server collected. installation should feel like installing one desktop app. a terminal-only operator should be able to do the same setup without opening a window.

the rebuild succeeds when that workflow is reliable, a busy station stays responsive with a large history, and the radio’s evidence is clear enough that an operator can decide whether to transmit again.

## who v1 serves

| operator                                 | job                                              | successful outcome                                                                                                                |
| ---------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| first-time desktop user                  | connect a companion and join the conversation    | identify the right radio, open a channel, send, and interpret the status without entering a command                               |
| returning cascadia or meshcord user      | keep history and take over an existing radio     | preview an import, verify counts and sample records, and reconnect the original identity with drafts and boards intact            |
| terminal operator                        | run and inspect a station without a desktop      | start the server, discover/connect a radio, read, send, watch, and diagnose using documented commands and machine-readable output |
| station operator investigating reception | understand the activity the receiver can observe | select a radio and time interval, inspect packet and signal evidence, and see gaps and unsupported metrics explicitly             |

## release scope

**ship together:** a local headless node server built with effect v4, an electron desktop app with refreshed chat and instruments, and an independently runnable cli. windows x64 is the proposed first packaged target, matching the current preview. the package includes the runtime, native transport components and a discoverable cli command. a single install provides both graphical and headless startup. switching between them attaches to the same profile.

**later releases:** additional clients, remote server connections, more packaged operating systems, other mesh protocols, and hardware-specific frequency sweeps. v1 publishes a versioned contract and tests multiple local clients. public deployment, remote administration and accounts for multiple people each require their own release decision.

## requirements and acceptance

| id  | v1 requirement                                                                                                                                                                                      | release demonstration                                                                                                                                                                                                              |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| r1  | a server owns each profile and attached companion. windows, terminal sessions and terminal interrupts have independent lifetimes.                                                                   | start from the cli without electron. attach desktop, quit both clients, receive traffic, then attach again. both show the same records. competing startup resolves to one server.                                                  |
| r2  | chat supports channels, dms, rooms, conversation drafts, search, read marks, and manual retry after a complete quiet interval.                                                                      | desktop and cli observe the same message and attempts. two competing retry requests produce one new attempt. an interrupted observation stays incomplete.                                                                          |
| r3  | boards preserve independent hosts, key verification, cached discussions/bulletins and durable request ids. mediamesh supports photo and voice through a verified media route.                       | lose a board receipt and recover one stored post. interrupt a transfer and recover it or show its explicit terminal state. a stock companion keeps working for chat.                                                               |
| r4  | retain the actual meshcore workflows across the current 24 destinations, including contacts, repeaters, map, device settings, firmware tools, diagnostics, scheduled operations and incident tools. | map each existing action to its replacement and fixture or bench evidence. verify a contact with a position and one without. each device mutation targets the explicitly selected radio. [parity inventory](../meshcord-parity.md) |
| r5  | one versioned api serves the electron app and a supported, scriptable cli. local cli coverage includes connection, chat, boards, media, station lookup, spectrum and operation status.              | the same contract tests run against both clients. a shell can consume structured results and follow observations. the cli can watch without marking anything read. [client contract](clients.md)                                   |
| r6  | refresh the whole desktop workflow, including themes, layout, typography, focus, status language, and customization recovery. keep chat as the landing view and network and map within one action.  | on a narrow window and with keyboard only, open a dm, re-send an eligible message, then return from a contact’s map position to the draft. switch themes mid-session and restore defaults. [desktop design](desktop.md)            |
| r7  | ship a capability-aware channel instrument, shared by both clients, using measurements the selected companion actually exposes.                                                                     | replay packet-only, richer telemetry, and disconnected fixtures. both clients report matching timestamps, units, provenance and missing intervals. [spectrum requirements](spectrum.md)                                            |
| r8  | bound the work of opening chat, processing sustained traffic, and serving slow subscribers.                                                                                                         | baseline the shipping app and run the specified 100,000-message, 1,000-contact benchmark on the same machine. publish the timings and memory evidence. [performance gates](verification.md)                                        |
| r9  | support recoverable migration with the same ownership boundaries as the radio data.                                                                                                                 | repeat a snapshot import, verify identities, messages, drafts and pending receipts, then rehearse rollback. preserve an ambiguous send for operator review. [cutover](architecture.md#migration-and-rollout)                       |
| r10 | own the shipping product path from both clients through the server to the companion. the standalone installer must build from the meshcord checkout and its declared, pinned dependencies.          | from a clean build host with no cascadia installation, package the desktop, cli, station and required native helper. inspect the import graph and archive; run usb/ble/tcp qualification with that package.                        |

## decisions for v1

- **one operator, multiple clients.** read marks and mute policy follow the operator and radio. each client owns its tab, scroll position and appearance. explicitly targeting a station is required for transmission.
- **radio identity is durable.** address a companion by its verified full public key. serial ports, bluetooth handles and channel slots can change. a re-used port or changed channel key must never redirect a queued send.
- **honest outcomes.** local acceptance, radio handoff, observed repeat, dm acknowledgement, board-host receipt and saved media each have their own meaning. the gui and cli use the same evidence.
- **own the application and driver behavior.** keep the wire compatibility, regression fixtures, codecs and proven libraries worth maintaining. replace dependencies on inherited application state and UI-controlled radio lifetimes. the [architecture](architecture.md) defines the new ownership boundaries.
- **ship offline.** reading cached content and local operation records works with the radio unplugged and the internet unavailable. online maps and broker-derived observations disclose their source. future remote clients will distinguish a lost server link from a lost radio link.

## first demonstration and release decision

the first vertical slice is one tcp companion, two clients, one channel and one persistent attempt history. the release adds usb and bluetooth, the full desk and terminal workflows, migration and the tested feature matrix. approve the first release only after the [verification gates](verification.md) have evidence or an explicit product decision revises scope. a working fixture and a physical radio observation are recorded separately.
