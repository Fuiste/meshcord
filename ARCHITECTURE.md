# meshcord architecture

the meshcord station is a headless node process built with effect v4. a named profile owns a sqlite database and can hold several companions. the electron desktop and the cli attach to that station under the same operating-system account. closing a client releases its subscription; an explicit station stop releases the radios.

```mermaid
flowchart LR
    D[Electron desktop] --> P[Isolated preload and main process]
    P --> A[Authenticated local API]
    C[CLI] --> A
    A --> S[Effect station services]
    S --> DB[SQLite worker and committed event log]
    S --> R[Radio sessions]
    R --> M[MeshCore companions]
```

| area                                                                   | responsibility                                                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [shared contracts](src/shared/stationContract.ts)                      | schemas for commands, identities, results and replayable updates                                       |
| [station](src/main/station)                                            | authenticated local transport, scoped radio connections, persistence, migration and the cli            |
| [desktop client](src/main/station/desktopClient.ts)                    | local station lifecycle and requests from electron                                                     |
| [preload](src/preload/station.ts) and [renderer](src/renderer/station) | a narrow bridge and the profile’s chat, network, map and operator tools                                |
| [fixtures](e2e/fixtures)                                               | disposable stations and simulated companions that exercise the desktop through its normal entry points |

a client can recover the receipt for a command by resubmitting its id and matching payload. sending again is a separate attempt. the station records observed relays, recipient acknowledgements and host receipts independently. the sqlite worker commits changes before the event stream publishes them, so another client can catch up from a cursor or request a fresh snapshot.

v2 ships a local api. radio tcp connects to a companion; it does not expose the station as a remote service. the product version is 2.0.0 and its wire api is v1.

[implementation guide](docs/rebuild/maintaining.md) · [wire contract and openapi](docs/rebuild/clients.md) · [architecture decisions](docs/rebuild/architecture.md) · [performance and verification](docs/rebuild/verification.md)
