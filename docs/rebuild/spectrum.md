# spectrum and channel activity

**v1 proposal.** an operator can inspect what one companion heard on its tuned frequency, see when the server was observing it, and export the same evidence from the cli. this works with the desktop closed. a meshcore chat channel is a logical address on the mesh. selecting a different conversation must never retune the receiver.

## lessons from cairnos

the cairnos app describes a live channel display with traffic, floor, airtime and selectable time markers. it offers five presentations of the channel data. with compatible cairn firmware it also advertises a trace, heat map and 24-hour floor history from the radio. for meshcord, the valuable interaction is selecting a moment and reading the actual observation, its age and its source. v1 prioritizes that interaction and an accessible table. a 24-hour meshcord view can use samples the server itself retained, with its offline intervals visible. [publisher’s app overview](https://www.cvhvisuals.com/cairn.html) · [developer’s app store listing](https://apps.apple.com/us/app/cairnos/id6819076554)

the cairn wio tracker l2 pro handheld documents a sweep across frequencies with a waterfall on the device. displaying that view on the handheld and exposing those bins through a companion protocol are separate capabilities. meshcord has yet to qualify either a sweep interface or a cairn history import. [cairn handheld guide](https://github.com/cvhviz/CAIRN/blob/main/docs/boards/wio-tracker-l2-pro.md#features)

meshcord already reads local radio and packet stats serially and discards late replies from a retired connection. its existing noise-floor trend helper limits history and deduplicates by observation time. carry those properties into a server-owned sampler. keep local readings, remote repeater reports and broker observations in separate series. [current stats reader](../../src/renderer/runtime/useMeshcoreRuntime.ts) · [existing trend behavior](../../src/renderer/lib/meshcore/noiseFloorHistory.ts)

## what v1 measures

| metric                       | evidence and interpretation                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| noise floor                  | a supported local radio-stats reply supplies the floor in dBm. plot one point per successful observation. a poll timestamp gives the time the server obtained the report.                                                                                                                                                    |
| received signal and snr      | a local packet observation with signal metadata supplies a point per received frame. decode wire snr in quarter-decibels once. a stats poll that returns the last packet’s rssi or snr can populate a **last reported** readout. repeated polls do not create extra packet dots.                                             |
| level above floor            | subtract the closest preceding valid floor in dBm from a packet’s rssi in dBm to get an estimated difference in dB. require the same receiver, tuning and a floor within one planned polling interval. expose both observation times. show unavailable when the pair is missing. the radio’s reported snr has its own field. |
| packets per minute           | compute `60 × change in receive count / elapsed seconds` between valid counter snapshots. if only packet events are available, label the count **observed packet events** and show its coverage. never add those two sources together.                                                                                       |
| receive and transmit airtime | separately divide the change in each cumulative airtime counter by elapsed seconds and multiply by 100. show the interval and whole-second input resolution. each percentage describes airtime accounted for by this companion. other emitters may occupy the channel without producing decoded packets.                     |

the official frame layout describes radio and packet counters, core uptime, and optional receive errors on longer packet frames. the driver declares capabilities from verified replies and frame layouts. unsupported or absent fields produce a reason and a null value. [meshcore stats frame specification](https://docs.meshcore.io/stats_binary_frames/)

## collection and history

- run one scoped, low-priority sampler per connected radio. start with a 15-second target between polls and skip a poll when the companion command lane is busy. subscribing from five clients schedules the same amount of radio work as subscribing from one. packet events arrive independently. opening spectrum issues no adverts, pings or retunes.
- record the radio identity, session epoch, tuning revision, observed frequency and bandwidth when known, source, timestamp, quality, and native units. store wall time for display and monotonic elapsed time for rates. absent radio sample times stay unknown. mqtt packet reports and remote repeater noise levels keep their own source identifiers.
- start a new interval on reconnect, retune, counter reset, or decreased uptime. a decreasing counter invalidates the interval until a new baseline arrives. firmware that supports wrap accounting needs a verified decoder fixture. never spread a change across a disconnected interval. mark missing coverage as a gap, including pauses for higher-priority radio work.
- retain fine-grained rf history for the most recent hour and one-minute aggregates for 24 hours per radio as initial defaults. bound retention by a per-radio byte or row quota as well as time. when evicting, return the earliest available cursor and coverage. retain floor min/max/last, sample count, elapsed coverage and source. compute longer-window rates by summing valid deltas and durations. rf history needs no message text, attachment bytes or channel keys.

## desktop and cli

open **network → spectrum**, find it in **all tools**, or pin it. lead with the receiver, tuned frequency, last observation age, and data source. show the floor over time, packet markers, and an aligned traffic and airtime strip. offer 15-minute, one-hour and 24-hour windows with the available resolution labeled. selecting a point freezes the cursor and shows its value, sample time and age. a keyboard-accessible table exposes the same points, units and gaps. pausing the display preserves server collection.

```sh
meshcord spectrum status
meshcord spectrum history --window 15m --json
meshcord spectrum watch --ndjson
```

all three accept `--radio <id>`. status lists available measurements and the reason for each unavailable one. history returns a bounded page with its time range, resolution, coverage and continuation cursor. watch emits typed observations and gaps. closing a watch releases only its subscription. a disconnected radio can serve retained history with its last observed time. [desktop design](desktop.md) · [client contract](clients.md)

## frequency sweeps after v1

a true frequency waterfall requires measured bins with center frequency, bandwidth or effective resolution, time, level and dwell metadata from a qualified adapter. v1 offers tuned-frequency time series. a firmware name, working mediamesh radio2 route, or long list of chat channels supplies no evidence of a sweep capability. hardware-native history and sdr input are also later adapters.

for an eventual exclusive scan, preview the range, dwell, duration and expected receive gap. require an explicit operator action and a server-held lease. prevent conflicting sends or scans, use a bounded duration, and restore and verify the original tuning on completion or cancellation. on crash or reconnect, recover saved tuning and verify it before resuming ordinary traffic. scope each scan to the physical transceiver it uses. some firmware time-shares one transceiver across named routes.

## release checks

1. replay a 60-second interval with six received packets, three seconds of rx time and one second of tx time. both clients report 6 packets/min, 5% rx and about 1.7% tx. a packet at −96 dBm paired with a fresh floor of −111 dBm gives 15 dB above floor. a reported snr of −2 dB remains a separate value.
2. replay a legacy short packet-stats frame, an unsupported query, repeated last-rssi replies, and a session with no floor. verify absent fields, unchanged packet count, and source-specific labels. a quiet, fully observed interval with equal counters may correctly show zero.
3. disconnect, change tuning, reset a counter, and inject a late reply from the old session. both clients render the same gap and resumed baseline. open two clients during a board operation and media transfer. the command trace must show one sampler and continued service for interactive traffic.
4. verify the basic evidence on a named physical companion before claiming support for that model and firmware. log the observed capability set and compare a known captured packet with the displayed observation. separately test an adapter that lacks optional stats. fixture-only capabilities remain labeled as such. [release verification](verification.md)
