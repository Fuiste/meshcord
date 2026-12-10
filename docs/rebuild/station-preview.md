# use meshcord from a terminal

the cli and desktop share the same local station. you can read a conversation from powershell while the desktop has the radio open, or run just the station and cli. if you're setting up a new radio, start with [companion firmware and local tuning](../install.md#prepare-your-radio).

## start the station

open **meshcord station terminal** from the windows start menu. the examples use the desktop’s `default` profile. if you chose another name, substitute it in each command.

if the desktop already opened that profile, run `meshcord station status --profile default --json` to check it. if the profile has no running station, start one in this terminal.

```powershell
meshcord serve --profile default
```

leave the serving terminal open. in a second **meshcord station terminal**, list your radios.

```powershell
meshcord radio list --profile default --json
```

for the [portable cli](../install.md#use-the-cli-on-its-own), open powershell in the extracted folder and use `.\meshcord.cmd` in place of `meshcord`. for a source checkout, see [building the station](../../CONTRIBUTING.md).

to connect a tcp companion, run `meshcord radio add-tcp <host> <port> --profile default`, then `meshcord radio connect <device-id> --profile default` with the returned id. on first connection, the station records the radio’s full public key. it reports a conflict if a different radio later appears at that address.

## connect over usb

if another client has the serial port open, disconnect it first. use `meshcord radio ports --profile default --json` to list the ports visible to this station host. match the path, manufacturer and serial number when supplied. register that path with `meshcord radio add-serial <port> --profile default --json`, then run `meshcord radio connect <device-id> --profile default` with the returned id. use `meshcord radio list --profile default --json` to check the resulting full radio key.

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

prefix each command with `meshcord --profile default` in the station terminal. in the portable cli directory use `.\meshcord.cmd --profile default` instead. specify `--radio <public-key>` when selecting between companions. if a send response is lost, repeat the _same_ command id, text, conversation and radio to recover the operation. `chat retry` explicitly requests a new attempt. a heard channel repeat is relay evidence. a recipient acknowledgement is separate evidence.

ctrl-c on a watch detaches that client. ctrl-c in the serving terminal stops the station and releases its radio. its database survives a restart. see [the command reference](clients.md#commands-in-the-current-cli) for more ways to use the radio.
