# meshcord rebuild wiki

meshcord runs a meshcore station that keeps receiving after you close the desktop. the electron app and cli share its radios, conversations and send history. this wiki covers the rebuild branch. the released 1.x app has a [separate operator guide](../meshcore.md).

start with the [product requirements](prd.md). the first acceptance test is simple: send from the desktop, watch the attempt from the cli, close both clients, receive a reply, then reopen either client to the same history.

to try the rebuild, [build the windows preview](windows-package.md), [connect from the desktop](station-desktop.md), or [start a station from the terminal](station-preview.md).

| i want to…                                         | guide                                                                                                                      |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| bring over cascadia or meshcord 1.x history        | [preview the import and rehearse rollback](profile-migration.md)                                                           |
| send a voice clip, photo or recurring message      | [mediamesh](station-media.md) · [scheduled broadcasts](station-broadcasts.md)                                              |
| find a contact, build a roster or follow a report  | [network and map](station-contacts.md) · [friends and teams](station-directory.md) · [incident desk](station-incidents.md) |
| change a radio channel or inspect a repeater       | [companion settings](station-radio-settings.md) · [repeater administration](station-repeaters.md)                          |
| protect a radio identity or check a firmware image | [identity backup and recovery](radio-identity.md) · [firmware maintenance](firmware-maintenance.md)                        |
| change the code or evaluate a release              | [maintainer guide](maintaining.md) · [feature coverage](station-coverage.md) · [verification](verification.md)             |

| design question                                                        | page                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------------- |
| who is this for, what ships, and how do we accept it?                  | [product requirements and v1 scope](prd.md)                   |
| where do device ownership, persistence and effect services live?       | [server architecture and migration](architecture.md)          |
| what can the cli do, and how do clients reconnect reliably?            | [desktop, cli and wire contract](clients.md)                  |
| how will chat, navigation, appearance and instruments feel?            | [desktop design, themes and customization](desktop.md)        |
| what can a radio actually measure, and what did we learn from cairnos? | [spectrum and channel activity](spectrum.md)                  |
| what evidence qualifies the release?                                   | [performance, parity, hardware and rollback](verification.md) |

## decisions to carry into implementation

- ship both local clients in v1. a separate server executable or entry point must work on a computer with no electron window open.
- keep one physical radio session per companion. local clients browse the same history and use one durable command path. a client closing or timing out cannot create a second transmission.
- preserve meshcore workflows while rebuilding the UI, data flow and driver. typed effect services own resource lifetimes. record timing baselines before claiming a performance improvement.
- give the operator a useful tuned-channel instrument even when the radio supplies only packet observations. surface measured floor, airtime or richer history when the hardware can substantiate it.
- prepare the contract for remote use. additional clients, network listening and frequency sweeps have separate future qualification gates.

## see the desktop

![the standalone desktop showing a channel and its send history](assets/station-chat.png)

the [desktop walkthrough](station-desktop.md) uses screenshots from the running app with a simulated companion. see the [appearance controls](assets/station-appearance.png), [receiver history](assets/station-spectrum.png) and [offline map](assets/station-map-pack.png). the [design guide](desktop.md) preserves the original studies and the rationale for navigation, themes and delivery evidence.

## release qualification

| question                                                        | evidence needed                                                                                                                                 | decision point                         |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| which physical serial and bluetooth combinations are qualified? | test enumeration, pairing, transfer, unplug and reconnect on the named stock companion and media-capable companion                              | before claiming support for that model |
| what telemetry can each supported model and firmware provide?   | capability probes, wire captures, known-value replay, and an independent receive test                                                           | before exposing each spectrum metric   |
| do the budgets hold on the release artifact?                    | reproduce the [recorded worker and desktop gates](verification.md#recorded-checks) with the candidate package                                   | before default profile cutover         |
| can existing operators move safely?                             | repeat the [1.1.1 rollback rehearsal](profile-migration.md#backup-and-rollback) and compare identity-scoped counts, drafts and pending receipts | before distributing the new installer  |

record subsequent design decisions beside the owning page. a proposal becomes a supported capability when the release verification record identifies its build, platform, hardware and passing evidence.
