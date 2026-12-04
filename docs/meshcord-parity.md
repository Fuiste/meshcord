# meshcore feature parity

meshcord exposes all 24 meshcore panel destinations in the cascadia fork of mesh client v6.11.0. the reference is commit `909391736e807f29fa2e45c40384defc0afb8eb8`. an independent list records section names, panel ids and displayed labels. the unit suite checks the launcher mapping and 25 nested meshcore capability flags. the electron suite opens each destination and checks its rendered contents. [baseline navigation](https://github.com/Fuiste/mesh-client/blob/909391736e807f29fa2e45c40384defc0afb8eb8/src/renderer/lib/navSections.ts) · [baseline capabilities](https://github.com/Fuiste/mesh-client/blob/909391736e807f29fa2e45c40384defc0afb8eb8/src/renderer/lib/radio/BaseRadioProvider.ts) · [parity regression](../src/renderer/components/meshcord/MeshcordParity.test.tsx)

## destinations

chat, network and map have permanent buttons. the conversation sidebar opens individual channels, dms, joined rooms and enrolled boards. all tools and the keyboard launcher reach every panel below. ids are the stable source identifiers. meshcore displays nodes as contacts and modules as repeaters.

| launcher section | panel ids                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| chat             | `Chat`, `Friends`, `Rooms`                                                                                                                        |
| boards           | `Boards`                                                                                                                                          |
| network          | `Nodes` (contacts), `TeamContacts` (contact cards), `TeamRoster`, `Modules` (repeaters), `RoomServers`, `TAK`, `ScheduledBroadcasts` (broadcasts) |
| map              | `Map`                                                                                                                                             |
| monitor          | `Diagnostics`, `Stats`, `Sniffer`, `RF`, `Graph`                                                                                                  |
| device           | `Connection`, `Radio`, `Telemetry`, `Admin` (administration), `Security`                                                                          |
| incident         | `Incident`                                                                                                                                        |
| app              | `App`                                                                                                                                             |

## history across radios

channel, dm and room read marks belong to the full public key of the local companion. when you switch radios, meshcord uses the receiving node id recorded in sqlite to keep private traffic with its receiver. if two radios share a channel key, the second radio can display the first radio's channel history without generating fresh unread bubbles. older rows without receiver metadata remain readable. the two-companion desktop fixture switches from a to b and back using an isolated database. [history ownership fixture](../e2e/meshcord-history-owner.spec.ts) · [read-mark regression](../src/renderer/lib/meshcordReadMarks.test.ts)

## workflow checks

playwright runs the meshcord desktop with a disposable profile and a simulated tcp companion. unit and component tests cover individual panel actions. run the desktop suite from the checkout with `pnpm build` followed by `pnpm test:e2e`. [build guide](meshcord-build.md#desktop-tests)

| workflow                     | what the tests exercise                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| first launch and history     | choose a radio, open offline or import a cascadia profile. switch radios and check that direct messages stay with the receiver. [startup](../e2e/startup.spec.ts) · [profile import](../src/renderer/components/meshcord/importCascadiaProfile.test.ts) · [history ownership](../e2e/meshcord-history-owner.spec.ts)                                                              |
| channels and direct messages | send through a companion connection, retry after a quiet listening window, and match a late repeat to the original attempt. search from a different view and open the matching conversation. [retry](../e2e/meshcord-retry.spec.ts) · [conversation search](../e2e/meshcord-conversation.spec.ts) · [chat actions](../src/renderer/components/ChatPanel.test.tsx)                 |
| rooms and boards             | receive room and board inbox traffic, browse cached content and keep an imported board receipt with its assigned radio after restart. [inbox](../e2e/meshcord-workspace.spec.ts) · [board ownership](../e2e/meshcord-board-ownership.spec.ts) · [board actions](../src/renderer/components/CascadiaBoardPanel.test.tsx) · [rooms](../src/renderer/components/RoomsPanel.test.tsx) |
| network and map              | open a contact's reported position, return to its contact record and manage offline maps. contacts with unknown coordinates remain available in network. [contact to map](../e2e/meshcord-contact-map.spec.ts) · [offline maps](../src/renderer/components/map/OfflineMapsSection.test.tsx)                                                                                       |
| connection and radio         | install the meshcore transports on a fresh profile, configure flood scope and exercise the companion command line. [desktop transports](../e2e/meshcord-companion-host.spec.ts) · [channel scope](../src/renderer/components/RadioPanel.channel-scope.test.tsx) · [companion cli](../src/renderer/components/MeshcoreCompanionCliSection.test.tsx)                                |
| monitoring and settings      | open every tool from the launcher, reload appearance and tak preferences, inspect diagnostics and filter the peer graph. [desktop navigation](../e2e/meshcord-workspace.spec.ts) · [diagnostics](../src/renderer/components/DiagnosticsPanel.test.tsx) · [peer graph](../src/renderer/components/PeerGraphPanel.test.tsx)                                                         |
| mediamesh                    | encode and open voice clips and photos offline. exercise transfer state and routing through the media session. [desktop codecs](../e2e/meshcord-media.spec.ts) · [media session](../src/renderer/lib/meshcordMedia/session.test.ts)                                                                                                                                               |

## validation boundaries

the windows 1.0 to 1.1 packaged upgrade check restored channel and dm history, contacts, the enrolled board, a saved draft, onboarding state and font size.

physical radio qualification covers bluetooth pairing, usb reconnection, on-air channel and dm delivery, separate live board hosts, and photo and voice exchange with a compatible radio2 peer, including an interrupted fetch. firmware flashing and live repeater administration also need bench runs. macos and linux installation, device permissions and lifecycle need checks on each platform.
