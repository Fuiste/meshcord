# desktop and cli contract

**v1 proposal.** the electron desktop and the independently runnable `meshcord` cli ship together. both use the same versioned station api for discovery, history, transmissions and progress. the windows x64 installer includes the server runtime and cli, so a terminal operator can run the station without launching electron or installing node. [product requirements](prd.md) · [server architecture](architecture.md)

## attach to a station

`meshcord serve --profile field` starts the server in the foreground for that profile. the desktop starts or attaches to the same per-user background server during onboarding. a profile lock elects one owner. a second launch reports the existing endpoint and version instead of opening a second radio session. ordinary cli commands attach to the selected profile and explain how to start it if it is offline. closing a client releases its streams. explicitly stopping the server lists outstanding operations, closes the companion, flushes durable state, and releases the lock.

use a windows named pipe restricted to the current user or a unix-domain socket in a user-owned directory. the endpoint and radio descriptors belong to the server host. a device selector displays that host, transport and observed identity. the desktop main process connects through a narrow preload bridge. the renderer only receives allowed actions and their results. the server validates the local principal, profile, radio ownership and required permission on every action. distinguish read, transmit and administrative actions in the command catalog. v1 opens no network listener. a later opt-in https listener will need identity, revocation, authorization and compatibility tests before remote clients ship.

## wire contract

publish effect schemas, an openapi description for http/json, and fixtures for the server-sent event stream. a stable error body carries a machine-readable code, a human explanation and the relevant operation or request id when known. clients check the major api version, tolerate additive fields, and use the capabilities returned by the server for the selected companion.

| surface                   | contract                                                                                                                                                                                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get /v1/snapshot`        | read authorized station status and bounded conversation summaries at one committed cursor. normal history and network queries return bounded pages and opaque page tokens. requesting the next history page does not mark anything read.                                   |
| `post /v1/commands`       | submit a schema-checked action with a client-generated command id, target and arguments. a durable asynchronous acceptance returns http 202, its operation id and initial state. immediate validation and permission failures have a typed error and no radio side effect. |
| `get /v1/operations/{id}` | read the accepted command, current state, evidence and timestamps. a disconnected client can inspect the same operation after reconnecting.                                                                                                                                |
| `get /v1/events`          | resume server-sent events after the snapshot cursor or the previous event id. each change carries a cursor, kind, scope and entity id. changes become visible after the database transaction commits.                                                                      |

for example, a client posting to `/v1/commands` might send the following. identifiers are illustrative. the server-issued conversation id binds the saved channel to its radio and key fingerprint.

```json
{
  "command_id": "cmd-42",
  "kind": "chat.send",
  "radio_id": "radio-a",
  "conversation_id": "channel-b",
  "text": "at the footbridge"
}
```

```json
{ "operation_id": "op-93", "state": "accepted", "message_id": "msg-18", "attempt": 1 }
```

retrying that http submission with the same command id and identical payload returns the original result. persist this binding per principal and profile across restarts. reusing the id with a different payload returns a conflict. if a client loses the initial response, it can resubmit the original id. a deliberate `chat.retry` uses a **new** command id plus the original message id and expected attempt number. the server atomically claims the next attempt only if the expected attempt is still eligible, the listening window ended quietly, and the original radio, destination and scope are available. racing cli and desktop requests produce one new send.

if the server crashes between radio handoff and recording the outcome, record **outcome unknown** on recovery. transport acceptance, relay observation, a dm acknowledgement, a board’s saved receipt and a completed media file are separate evidence. a board write retry retains the original host request id. cancelling a watch or losing an http response never commands another transmission.

### replay and slow clients

read the snapshot and its high-water cursor consistently. feed all subsequently committed changes through one cursor-ordered stream for that subscription. cursors are opaque and scoped to a profile generation, principal and subscription. duplicates on reconnect are harmless when applied by cursor and entity revision. a short lived connection stays current through a snapshot plus replay.

cap each subscriber queue. if it falls behind, close its stream and let it resume from the last cursor it applied. an expired cursor or replaced profile yields `resync_required` with a fresh snapshot path. spectrum samples may be coalesced into labeled aggregates with coverage. durable message and operation events require replay or an explicit resync. client backpressure cannot stall the radio receive loop. [spectrum sample semantics](spectrum.md)

## a two-client session

this proposed session uses identifiers returned by the fixture server. in one terminal, run `meshcord serve --profile field`. open the desktop on that profile and use a second terminal for the following steps.

```sh
meshcord --profile field radio list --json
meshcord --profile field radio connect device-a
meshcord --profile field chat list --radio radio-a --json
meshcord --profile field chat send channel-b --radio radio-a --text "at the footbridge" --command-id cmd-42 --json
meshcord --profile field operation get op-93 --json
meshcord --profile field chat watch --radio radio-a --ndjson
```

the send returns the operation id; `op-93` is the illustrative response above. scripting clients can supply a stable `--command-id` for a mutation. otherwise the cli generates one and makes it available even when the server response is lost. repeating that command id recovers the original operation. ctrl-c on the watch closes the stream. the desktop still shows the message and the server keeps listening.

## cli vocabulary

global `--profile` selects the station profile. radio-specific commands accept `--radio <id>`. require an explicit selection when multiple radios could satisfy the command. identifiers, capabilities and channel choices come from the server. human output can include names and relative times. `--json` returns one machine-readable result, and `--ndjson` emits one typed record per line for a watch. diagnostics and prompts use stderr. noninteractive use with missing required input exits with an error.

| task                 | proposed commands                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| setup and status     | `meshcord serve`, `meshcord station status`, `meshcord radio list`, `meshcord radio connect <device-id>`, `meshcord radio disconnect`. return pairing challenges explicitly and accept sensitive responses through masked input. support a profile import preview before applying it.                                                                                          |
| chat                 | `meshcord chat list`, `meshcord chat history <conversation>`, `meshcord chat send <conversation> --text <text>`, `meshcord chat retry <message> --attempt <n>`, `meshcord chat read <conversation> --through <message>`, `meshcord chat watch --ndjson`. opening history or a live stream leaves unread marks alone.                                                           |
| boards and media     | `meshcord board list`, `meshcord board check`, `meshcord board join`, `meshcord board threads`, `meshcord board reply`, `meshcord media send`, `meshcord media fetch`, `meshcord operation get <id>`. distinguish cached reads from radio fetches. upload and download attachment bytes as streams with bounded sizes and digest verification. the client owns file selection. |
| network and map data | `meshcord network contacts`, `meshcord network station <id>`, `meshcord network positions`. a position includes source and age. opening a contact or reading its cached position causes no radio probe.                                                                                                                                                                        |
| spectrum             | `meshcord spectrum status`, `meshcord spectrum history --window 15m --json`, `meshcord spectrum watch --ndjson`. both clients see the same reported units, unknowns and gaps.                                                                                                                                                                                                  |

mutating cli commands accept `--command-id <id>` so scripts can recover from a lost response. exit `0` for a successful query or durable command acceptance. a sending command prints the operation id. `operation get` reports eventual state and evidence independently. use stable nonzero exits for invalid input (`2`), denied access (`3`), unreachable service (`4`), rejected precondition or conflict (`5`), interrupted request with unknown acceptance (`6`), and incompatible api or unsupported capability (`7`). interrupting a watch via ctrl-c exits `130`. a live event or result uses stdout exclusively in machine-readable mode.

## client acceptance

with one disposable profile, connect a fixture using the cli, send from the desktop, close both clients, receive a reply, and compare the history from each. repeat the lost-response command with its original id and count one radio handoff. race two deliberate retries and count exactly one new attempt. leave a cli following chat and verify that the desktop unread mark moves only on an explicit read. stall a subscriber until it must resync while another client receives timely updates. qualify a previous wire fixture and an unsupported major version, plus terminal-only startup on a clean install. [desktop design](desktop.md) · [verification plan](verification.md)
