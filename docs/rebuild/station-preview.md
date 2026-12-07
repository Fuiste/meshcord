# use the station cli

for first launch, data transfer and room access, follow the [desktop operator guide](./station-desktop.md).

to configure the connected companion or join a channel, use the [radio settings guide](./station-radio-settings.md).

to request live repeater status or administer a remote repeater through its companion, see [repeater management](./station-repeaters.md).

the station owns each meshcore connection, history, unread counts and send attempts. desktop and cli clients attach to the same profile. choose a separate profile for experiments. the [windows package](windows-package.md) includes the runtime and both clients.

## start the station

for a desktop installation, open **meshcord station terminal** and run `meshcord serve --profile field`. to run the host from source, use node 24 and the pnpm version pinned in `package.json`. run the following commands from the root of the checkout.

```sh
pnpm install --frozen-lockfile
node scripts/build-station.mjs
node dist-electron/station/meshcord.cjs serve --profile field
```

leave the serving terminal open. inspect it from a second terminal.

```sh
node dist-electron/station/meshcord.cjs station status --profile field --json
node dist-electron/station/meshcord.cjs radio list --profile field --json
```

to connect a tcp companion, release its connection in the previous app, then run `radio add-tcp <host> <port>` and `radio connect <device-id>` with the same profile. registration returns the device id. the first successful handshake pins its full radio public key. the station reports a conflict if a different companion later appears at that address.

## connect over usb

release the serial port in the previous client. use `meshcord radio ports --profile field --json` to list the ports visible to this station host. match the path, manufacturer and serial number when supplied. register that path with `meshcord radio add-serial <port> --profile field --json`, then run `meshcord radio connect <device-id> --profile field` with the returned id. use `meshcord radio list --profile field --json` to check the resulting full radio key.

## connect over bluetooth on windows x64

scripts can use `radio bluetooth --handles` to discover a provider and its opaque device handle. pass them unchanged to `radio pair-ble <handle> --provider <provider>` or `radio add-ble <handle> --provider <provider>`. the station advertises this interface as `bluetooth.discovery.v1`. windows address registrations continue to resolve to the same saved device.

run `radio bluetooth` to scan for nearby meshcore or nordic uart advertisements and list bluetooth low energy devices already paired in windows. check the name and address on the companion. if it is unpaired, use `radio pair-ble <address>` and finish the windows pairing prompt. use `radio add-ble <address>`, then `radio connect <device-id>` with the id returned by registration. the station verifies the meshcore identity and pins its full public key to the registered endpoint. you can also initiate pairing in windows bluetooth settings.

the station owns the gatt connection while desktop and cli clients come and go. pairing and scanning are explicit actions. reconnecting uses the saved endpoint. a dropped connection during a send produces an unknown outcome until evidence arrives. compatibility with a particular companion, firmware and windows adapter needs a physical exchange. [meshcore companion protocol](https://github.com/meshcore-dev/MeshCore/wiki/Companion-Radio-Protocol) · [windows gatt client](https://learn.microsoft.com/en-us/windows/apps/develop/devices-sensors/gatt-client)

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

prefix each command with `meshcord --profile field` in the station terminal. in the portable cli directory use `.\meshcord.cmd --profile field` instead. specify `--radio <public-key>` when selecting between companions. if a send response is lost, repeat the _same_ command id, text, conversation and radio to recover the operation. `chat retry` explicitly requests a new attempt. a heard channel repeat is relay evidence. a recipient acknowledgement is separate evidence.

ctrl-c on a watch detaches that client. ctrl-c in the serving terminal stops the station and releases its radio. its database survives a restart. the [release checklist](verification.md) tracks the evidence required for broader distribution.
