# run the station preview

this source preview lets two clients share one meshcore tcp companion. the station owns the connection, history, unread counts and send attempts. use a separate profile to try it. your existing meshcord desktop profile has its own database.

## start the station

use node 24 and the pnpm version pinned in `package.json`. from the root of the checkout, run:

```sh
pnpm install --frozen-lockfile
node scripts/build-station.mjs
node dist-electron/station/meshcord.cjs serve --profile field
```

leave that terminal open. in a second terminal, run:

```sh
node dist-electron/station/meshcord.cjs station status --profile field --json
node dist-electron/station/meshcord.cjs radio list --profile field --json
```

to connect a tcp companion, release its connection in the previous app, then run `radio add-tcp <host> <port>` and `radio connect <device-id>` with the same profile. registration returns the device id. the first successful handshake pins its full radio public key. the station reports a conflict if a different companion later appears at that address.

## use chat

| command                                                          | result                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| `chat list --json`                                               | conversation ids, previews and unread counts                     |
| `chat history <conversation> --limit 50 --json`                  | newest messages first, with an optional cursor for the next page |
| `chat watch --ndjson`                                            | resume from an earlier committed change with `--after <cursor>`  |
| `chat read <conversation> --through <message>`                   | advance the shared read position explicitly                      |
| `chat send <conversation> --text "hello" --command-id field-001` | transmit and return an operation id                              |
| `operation get <operation-id> --json`                            | inspect the latest radio evidence                                |
| `chat retry <message> --attempt 1 --command-id field-002`        | request a second transmission after a quiet observation window   |

prefix each command with `node dist-electron/station/meshcord.cjs --profile field`. specify `--radio <public-key>` when selecting between companions. if a send response is lost, repeat the _same_ command id, text, conversation and radio to recover the operation. `chat retry` explicitly requests a new attempt. a heard channel repeat is relay evidence. a recipient acknowledgement is separate evidence.

ctrl-c on a watch detaches that client. ctrl-c in the serving terminal stops the station and releases its radio. its database survives a restart. the [release checklist](verification.md) tracks the evidence required for broader distribution.
