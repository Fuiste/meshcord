# station worker measurements

on december 3, 2026, the station worker served the newest 50 messages in 0.348 ms at p95 on a 100,000-message fixture. the measurement starts before posting the worker request and ends after its answer reaches the caller. run `node scripts/bench-station-store.mjs` from the repository root with the project's node runtime and dependencies.

| operation                                  | p50 ms | p95 ms | p99 ms |
| ------------------------------------------ | -----: | -----: | -----: |
| sidebar projection, first 50               |  0.148 |  0.241 |  0.443 |
| busy conversation, newest 50               |  0.225 |  0.348 |  0.546 |
| busy conversation, preceding 50            |  0.256 |  0.354 |  1.724 |
| contacts, first 100                        |  0.362 |  0.451 |  0.749 |
| contacts with locations, first 100         |  0.346 |  0.436 |  0.600 |
| inbound frame to committed worker response |  0.556 |  0.982 |  1.232 |

each row covers 200 serial requests. seed 1 contains 32 channels, four direct conversations, 1,000 contacts and two receiving radios. bulk fixture construction precedes all timings. worker startup took 24.004 ms after the fixture was written. the sqlite database occupied 30,679,040 bytes. the benchmark node process used 90 mib rss at the final measurement.

the host ran windows x64 build 26200, node 24.22.3 and an amd ryzen 9 9950x3d2 with 62 gib of usable ram. the operating system could cache the freshly seeded file. http transport, electron painting, the packaged app process tree, sustained traffic and live radio latency are separate [verification scenarios](./verification.md).
