# station worker measurements

on december 3, 2026, the station worker served the newest 50 messages in 0.504 ms at p95 on a 100,000-message fixture using schema v18. the measurement starts before posting the worker request and ends after its answer reaches the caller. run `node scripts/bench-station-store.mjs` from the repository root with the project's node runtime and dependencies. [benchmark source](../../scripts/bench-station-store.mjs)

| operation                                  | p50 ms | p95 ms | p99 ms |
| ------------------------------------------ | -----: | -----: | -----: |
| sidebar projection, first 50               |  0.376 |  0.461 |  2.612 |
| busy conversation, newest 50               |  0.443 |  0.504 |  0.736 |
| busy conversation, preceding 50            |  0.454 |  0.523 |  0.564 |
| contacts, first 100                        |  0.589 |  0.669 |  0.978 |
| contacts with locations, first 100         |  0.598 |  0.680 |  0.849 |
| inbound frame to committed worker response |  0.706 |  1.628 |  4.884 |

each row covers 200 serial requests. seed 1 contains 32 channels, four direct conversations, 1,000 contacts and two receiving radios. bulk fixture construction precedes all timings. worker startup took 35.326 ms after the fixture was written. the sqlite database occupied 39,632,896 bytes. the benchmark node process used 95 mib rss at the final measurement.

the host ran windows x64 build 26200, node 24.22.3 and an amd ryzen 9 9950x3d2 with 62 gib of usable ram. the operating system could cache the freshly seeded file. http transport, electron painting, the packaged app process tree, sustained traffic and live radio latency are separate [verification scenarios](./verification.md).
