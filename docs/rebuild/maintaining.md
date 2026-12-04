# maintaining the station

start with one disposable profile and the [terminal guide](station-preview.md). the station works with the desktop closed. an ordinary feature should be usable through the same command or query from either client.

## find the code

| change                               | start here                                                                                                                                                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a wire command, result, or event     | [shared contract](../../src/shared/stationContract.ts), [http routes](../../src/main/station/routeCatalog.ts), [openapi generation](../../src/main/station/openApi.ts)                                               |
| radio lifetime, identity or handoff  | [radio registry](../../src/main/station/radios.ts), [companion session](../../src/main/station/meshcoreSession.ts), [outbox](../../src/main/station/outbox.ts)                                                       |
| durable records, cursors or recovery | [database worker](../../src/main/station/storeWorker.ts), [store](../../src/main/station/store.ts), [migrations](../../src/main/station/storeSchema.ts)                                                              |
| a terminal command                   | [argument parser](../../src/main/station/cliPlan.ts), [runner](../../src/main/station/cliRunner.ts)                                                                                                                  |
| a desktop action                     | [station client](../../src/main/station/desktopClient.ts), [window ipc](../../src/main/ipc/station-window.ts), [preload](../../src/preload/station.ts), [workspace](../../src/renderer/station/StationWorkspace.tsx) |
| a theme, color or spacing change     | [appearance tokens and validation](../../src/renderer/station/appearance.ts), [workspace stylesheet](../../src/renderer/station/station.css), [desktop design](desktop.md)                                           |
| distribution                         | [standalone build](../../scripts/build-station-desktop.mjs), [installer verification](windows-package.md)                                                                                                            |

the [entry-point tests](../../src/architecture/stationBoundaries.test.ts) trace the actual dependency graph. the cli and server can run without electron. the desktop requests station data over the client contract. its local raster map reader opens the operator-selected tile file read-only.

## trace a change

1. express a new public value in an effect schema. decode it at the process boundary. for a new http route, register the method and path in the route catalog. keep compatible additive fields optional and document how an older client behaves.
2. put the operation with the service that owns its state. acquire resources in a scope and release them on interruption. a queued transmission retains a durable command id. retrying the same request must return its existing receipt.
3. write SQLite changes in the station worker. update the records and change cursor in the same transaction. page lists through indexed keys. a renderer should be able to reload the current page after missing any number of events.
4. wire the existing client adapters to the new operation. show the radio, destination and observed result before exposing actions that depend on them. preserve the draft and reading position during a refresh.
5. exercise the real entry point with a disposable profile and a [loopback companion](../../e2e/fixtures/meshcore-radio.ts). include the failure or restart case that would lose data or duplicate a transmission. record the operator workflow in [feature coverage](station-coverage.md).

## run the checks

from the repository root with the pinned node and pnpm versions installed:

```powershell
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm exec tsc --noEmit -p tsconfig.main.json
pnpm exec tsc --noEmit -p tsconfig.e2e.json
pnpm exec vitest run src/main/station/cli.integration.test.ts
node scripts/build-station-desktop.mjs
pnpm exec playwright test e2e/station-workspace.spec.ts e2e/station-launch.spec.ts
```

the two-client fixture covers connectivity and send recovery. run the affected feature's adjacent tests as well. for a distribution candidate, use the [packaged tests](windows-package.md), [timing fixtures](station-desktop-measurements.md) and [release gates](verification.md). record the exact artifact and distinguish fixtures from observations on named equipment.
