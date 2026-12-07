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

## december 7 windows candidate

the candidate used the same 100,000-message fixture, desktop and concurrent cli watch. each cell below includes all 200 measured samples after warm-up. the windows desktop stayed focused at 3440 × 1440 and 60 hz. a gpu utilization sample during the preceding default-renderer run on this pc recorded 100 percent. the 100 ms p95 gate applies independently to each column.

| scenario                         | default p95 | default p99 | software p95 | software p99 |
| -------------------------------- | ----------: | ----------: | -----------: | -----------: |
| select cached conversation       |    30.83 ms |    30.94 ms |     18.77 ms |     20.27 ms |
| select with background media     |    30.91 ms |    31.13 ms |     19.28 ms |     21.21 ms |
| sqlite commit to presented frame |   105.05 ms |   120.99 ms |     94.25 ms |    269.14 ms |
| commit to frame with media       |   119.67 ms |   331.39 ms |     94.44 ms |    310.62 ms |

**default rendering passed both selection gates and missed both inbound gates. software rendering passed all four.** the default run served 2,095 requests and 15,727,226 response bytes, with at most three requests admitted to the database workers at once. socket receipt to durable commit was 1.92 ms p95 idle and 1.89 ms under media. the correct inbound row reached the visible transcript at approximately 20.72 and 20.99 ms p95, respectively. the interval from setting the renderer marker to capture callback was 85 and 98 ms p95. those diagnostics use the local millisecond wall clock for the marker boundary. the acceptance gate continues to use the monotonic clock end to end.

the default run completed five background media transfers. the software comparison used the identical binary with chromium’s `--disable-gpu` launch argument and reported software compositing. to reproduce that comparison set `MESHCORD_BENCH_SOFTWARE=1` in the benchmark process. recorded package sha256 values were `e3844ff0b163bc6d768ed21acdf487eb100c0e136c84529568406a355a130b8f` for `app.asar` and `cb3ed07a902ecca791d754cc63141ae1569acd08574c16c6d1262aff2ff45f46` for the station bundle.

the same candidate ran twenty map and profile-switch cycles, then replayed simulated radio traffic for thirty minutes with a desktop and cli attached. the station stored all **1,834** distinct injected messages and all **458** raw packet observations. it finished with zero pending sends. the cli observed 3,669 change or checkpoint records. the station recorded a peak of 2 subscriptions, 2,369 requests, 9,836,660 response-body bytes, and a peak store queue depth of 4. the probe covered the station, its sqlite writer and its reader. across steady replay samples, whole-process-tree private memory ranged from 525.2 to 543.7 mib. [endurance method](#reproduce-the-endurance-run)

## december 7 import under live traffic

run `node scripts/bench-station-import.mjs` from the repository root to reproduce the overlap benchmark in a temporary station profile.

a synthetic donor supplied 100,000 messages across eight channels. two clients repeatedly paged history and archive metadata while a third submitted a numbered live frame, waited for its store-worker reply, then paused 12 ms. the number of frames varies with import duration. latency here includes worker admission and a durable write. [repeatable overlap regression](../../src/main/station/profilePressure.test.ts) · [publication and export regression](../../src/main/station/profilePublication.test.ts)

| sqlite layout                        | numbered frames stored | live write p95 | longest live write |
| ------------------------------------ | ---------------------: | -------------: | -----------------: |
| one worker serving reads and writes  |         1,517 of 1,517 |       1,380 ms |           2,200 ms |
| one writer and a separate wal reader |             990 of 990 |        15.2 ms |           314.6 ms |

the final candidate also uses a message-id index to resolve archived reply parents. with the same workload it stored **865 of 865** live frames and served **720** browse requests. browse p95 fell from 1,554 ms to **42.8 ms**. live writes took **47.0 ms p95**, 52.5 ms p99 and 59.1 ms maximum. the different sample counts reflect how quickly the independently paced readers and writer finished. on the same donor, moving message and search index construction into resumable batches reduced the final publication transaction from 6,324 ms to 24 ms. these are local measurements under import load.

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
