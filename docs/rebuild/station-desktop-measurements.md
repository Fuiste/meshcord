# packaged desktop latency

on december 3, 2026, the windows x64 station preview met the 100 ms p95 targets for opening a cached conversation and displaying a committed inbound message. the run used one packaged desktop, the bundled node station, a second cli subscribed to changes, and a loopback meshcore companion. the map stayed closed.

| interval                                  | background media | samples | p50 ms | p95 ms | p99 ms |
| ----------------------------------------- | ---------------- | ------: | -----: | -----: | -----: |
| conversation selection to presented frame | idle             |     200 |  36.39 |  38.99 |  41.10 |
| conversation selection to presented frame | receiving        |     200 |  36.44 |  39.77 |  44.56 |
| inbound sqlite commit to presented frame  | idle             |     200 |  24.41 |  32.45 |  90.03 |
| inbound sqlite commit to presented frame  | receiving        |     200 |  22.97 |  31.39 |  80.03 |
| inbound socket receipt to sqlite commit   | idle             |     200 |   0.99 |   1.55 |   5.12 |
| inbound socket receipt to sqlite commit   | receiving        |     200 |   0.89 |   1.27 |   4.00 |

the profile started with 100,000 messages across 32 channels and four direct or room conversations, 1,000 contacts and two radio identities. each measured scenario followed 12 warm-up samples. the cli observed 1,421 event or checkpoint lines. the background receiver accepted 543 media parts and completed four 120-part transfers.

## reproduce

build a windows x64 unpacked distribution and run the benchmark from the repository root with node 24.

```sh
node scripts/build-station-desktop.mjs --dir
node scripts/bench-station-ui.mjs
```

the harness copies the distribution into a fresh temporary directory and verifies that its native serial and leveldb modules resolve inside that copy. it uses a current-user fixture profile and a simulated tcp companion. it closes the desktop, stops the station and removes its temporary data. set `MESHCORD_BENCH_PACKAGE` to select another unpacked distribution. `MESHCORD_BENCH_SAMPLES=2` provides a short calibration run. the standard run enforces both p95 gates with and without media.

## measurement boundaries

- the report records native window focus, minimize state, document visibility and focus changes for each scenario, including warm-up. a short marker animation before each warm-up samples renderer and compositor capture intervals on the same window. focus changes and calibration intervals are diagnostic metadata and never exclude latency samples.
- for cached selections, the electron main process timestamps the mouse-down immediately before dispatching it to the sidebar button. the harness alternates two populated conversations and verifies each newest message against sqlite.
- for inbound messages, a benchmark-only preload timestamps the local socket data event containing the identifiable frame. a worker probe timestamps immediately after the sqlite `COMMIT` call returns for that message. the probes use node’s monotonic high-resolution clock on the same windows host.
- a renderer probe checks that the expected final row occupies the visible transcript, then paints a small unique color marker. the electron main process captures frame-presentation events, identifies the marker pixel and records the timestamp at callback entry. the harness verifies the conversation and sqlite message identity. this endpoint includes compositor capture and callback delivery. display scanout and radio propagation are outside the interval. [electron frame-presentation api](https://www.electronjs.org/docs/latest/api/web-contents#contentsbeginframesubscriptiononlydirty-callback)

## environment

windows 10.0.26200, ryzen 9 9950x3d2, 62 gib os-visible memory, t-force tm8ffh004t nvme, balanced power plan. electron reported 3440 × 1440 at 60 hz with display scale 1. the package used electron 45.4.1 and node 24.23.0.

| measured binary                  | sha-256                                                            |
| -------------------------------- | ------------------------------------------------------------------ |
| `resources/app.asar`             | `a958ea0734bca82771f0918a9167f00c38ef346668277883bd4a7fffcf4b4222` |
| `resources/station/meshcord.cjs` | `d2e778a1c31492d0acb470f9c2a7e55759211842d0abed6b5cf06049a0abe769` |

## previous desktop comparison

on the same windows machine, the packaged 1.1.1 desktop took **163.36 ms p95** to present the newest cached row after a conversation switch. the rebuilt desktop took **38.99 ms p95** in the matching idle case. each result uses 200 measured selections after twelve warm-ups.

| cached selection | p50 ms | p95 ms | p99 ms |
| ---------------- | -----: | -----: | -----: |
| meshcord 1.1.1   | 129.10 | 163.36 | 172.17 |
| station preview  |  36.39 |  38.99 |  41.10 |

the [1.x harness](https://github.com/Fuiste/meshcord/blob/a569e6f6db6f101860c9cc40bd0c8bfa740a3fcb/scripts/bench-legacy-chat.mjs) launches a temporary copy of the previous binary with a fresh user-data directory. it seeds that version’s own database with 100,000 messages, 1,000 contacts, 32 channel histories and two radio identities. it connects the desktop to a loopback companion and alternates between two populated channels. both versions use the same main-process click clock and frame capture. the 1.x probe checks the unique seeded message text and its visible row key. the station probe checks the persisted message id. the 1.x package used electron 45.4.1 and its `app.asar` sha-256 was `2ad031d99833cfc87837324bcdf8aa403dec2c7b4262c1c6720cb8db45ec583a`.

to reproduce the historical baseline, run the command below in a separate checkout of the linked harness revision.

```powershell
$env:MESHCORD_BENCH_LEGACY_PACKAGE = 'c:\fixtures\meshcord-1.1.1\win-unpacked'
node scripts/bench-legacy-chat.mjs
```

this comparison covers opening warm, cached conversations. the old client has no independent cli event subscriber. cold launch, inbound paint, media transfers and physical radio latency have no 1.x comparison here.

## thirty minutes under load

the same preview binaries identified above completed twenty map/profile cycles and thirty minutes of continuous replay on the reference machine. all **1,829** newly injected messages were distinct in the database. the station retained all 457 injected raw packet observations and finished with zero waiting sends. the cli observed 3,659 change or checkpoint records. [per-process and whole-tree measurements](assets/station-endurance.csv)

| sample                                                  | process-tree private mib | working set mib |
| ------------------------------------------------------- | -----------------------: | --------------: |
| initial chat, 100,000 persisted messages                |                    409.5 |           529.0 |
| after twenty cycles                                     |                    631.7 |           758.6 |
| during the eighty-message burst                         |                    651.5 |           777.2 |
| minimum–maximum across the thirty steady replay samples |              436.5–450.1 |     582.9–603.2 |
| after final drain                                       |                    447.7 |           601.6 |

the nine observed processes included the desktop, renderer, gpu and utility processes, the station host with its worker, the cli watch and three shell/console helpers. at the end, station private bytes were 109.3 mib, renderer 73.7 mib, desktop main 78.7 mib and gpu 104.4 mib. working-set totals sum each process and can count shared pages more than once. the renderer kept sixty transcript rows. one window and eleven web-contents listeners were present throughout. the server observed at most two event subscriptions, 5,638 local requests and 58,747,696 response-body bytes. its highest one-second p99 event-loop delay was 167.0 ms; the worker’s highest was 24.7 ms. these are worst sampled intervals across startup, transitions and replay.

without forced collection, renderer heap usage during steady replay ranged from 8.3 to 9.3 mib. browser listener counts varied until garbage collection. a separate twenty-cycle census collected the renderer heap before and after the cycles and after a short replay. each collected sample had one document, 221 javascript event listeners and two server subscriptions. dom node counts were 700, 702 and 702; used heap was 3.30, 7.49 and 7.71 mib. the map module loads on its first visit. the results cover this workload, build and duration.

## reproduce the endurance run

build the unpacked windows package as above. use a fresh results directory outside playwright’s `test-results` directory. the optional ndjson file records each sample as it arrives. the harness refuses to overwrite an existing ndjson trace.

```powershell
$results = Join-Path $env:TEMP ('meshcord-bench-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $results | Out-Null
$env:MESHCORD_BENCH_SOAK_MINUTES = '30'
$env:MESHCORD_BENCH_SOAK_CYCLES = '20'
$env:MESHCORD_BENCH_TRACE = Join-Path $results 'samples.ndjson'
node scripts/bench-station-ui.mjs > (Join-Path $results 'report.json')
Remove-Item Env:MESHCORD_BENCH_SOAK_MINUTES, Env:MESHCORD_BENCH_SOAK_CYCLES, Env:MESHCORD_BENCH_TRACE
```

the fixture uses one persistent electron window, a separate station process with a sqlite worker, and an independently attached cli watch. each of twenty cycles opens and closes the map, switches out of the active profile, and attaches the desktop client to that profile again. the [separate launch test](../../e2e/station-launch.spec.ts) also exercises independent desktop processes and a surviving station.

for the separate post-collection census, set `MESHCORD_BENCH_GC_CENSUS=1`, use `MESHCORD_BENCH_SOAK_MINUTES=0.25`, keep twenty cycles and choose new output paths. the thirty-minute run above used natural garbage collection.

after the cycles, the [replay harness](../../scripts/station-soak.mjs) sends a burst of eighty simulated messages, waits for the database to drain, then injects roughly one message per second for thirty minutes. every fourth message adds a raw packet observation. it counts unique persisted inputs after draining and checks single-window, sixty-visible-row, retained-event and active-subscription bounds. the imported map-pack path and media transfers are separate fixtures. this endurance run uses the bundled coastline and zero media artifacts. [map-pack fixture](../../e2e/fixtures/station-map-pack-desktop.ts) · [concurrent media latency](#packaged-desktop-latency)
