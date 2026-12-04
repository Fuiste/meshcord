# meshcord rebuild wiki

**design proposal for review.** the first release delivers an electron desktop app, a command-line client and the headless meshcore station they share. this wiki describes the proposed rebuild. for instructions for the installed preview, use the [current operator guide](../meshcore.md).

start with the [product requirements](prd.md). the first acceptance test is simple: send from the desktop, watch the attempt from the cli, close both clients, receive a reply, then reopen either client to the same history.

to exercise the source implementation, follow [run the station preview](station-preview.md).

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

## review the proposed desktop

![proposed night-theme channel with a quiet send and its attempt inspector](assets/chat-study.png)

the [desktop design](desktop.md) includes three studies using fictional stations and readings. inspect a send attempt in [night chat](assets/chat-study.png), select a measured packet in the [daylight spectrum view](assets/spectrum-study.png), or preview a theme in [appearance settings](assets/appearance-study.png). compare them with the [released chat workspace](../images/meshcord-workspace.png).

## decisions still to validate

| question                                                       | evidence needed                                                                                                        | decision point                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| which native serial and bluetooth backends will ship?          | enumerate, pair, transfer, unplug and reconnect on the target os using a stock companion and a media-capable companion | before replacing the current driver   |
| what telemetry can each supported model and firmware provide?  | capability probes, wire captures, known-value replay, and an independent receive test                                  | before exposing each spectrum metric  |
| do the data and rendering budgets hold on the release machine? | reproducible archive, concurrent desktop and cli, before/after traces and the two p95 gates                            | before default profile cutover        |
| can existing operators move safely?                            | repeated imports, identity-specific reconciliation, pending receipt recovery and a rehearsed rollback                  | before distributing the new installer |

record subsequent design decisions beside the owning page. a proposal becomes a supported capability when the release verification record identifies its build, platform, hardware and passing evidence.
