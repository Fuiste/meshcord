# scheduled broadcasts

open **broadcasts** and select one of the twelve slots. choose a name, a single-packet message, a recurrence and up to eight targets. the station identifies a target by the full receiver public key and the channel-key fingerprint or room-host public key. a renamed channel can still match. a rotated or ambiguous key skips the target.

**save broadcast** stores the definition. to run it on a timer, enable its **scheduled runs** checkbox and the profile-wide **run scheduled broadcasts** switch. both switches start off. **send now** sends the saved definition once, even with the timer disabled, and preserves its next scheduled time. each target also has an enable switch.

the station uses its host’s local timezone, shown at the top of the page. weekly schedules use a weekday. every-other-week schedules use a weekday and an anchor date. monthly schedules skip months that lack the chosen date. a spring-forward time moves through the clock gap and a repeated fall-back time fires once. the station handles broadcasts after the desktop closes. an overdue occurrence at startup or after sleep is skipped.

targets are at least ten seconds apart. the whole run expires five minutes after its occurrence. a disconnected radio, unavailable channel, or room without a current write grant skips that target. history records what happened to each target. **queued** means the durable chat outbox accepted it. inspect the accompanying delivery state for a repeat, direct acknowledgement or unknown outcome. an interrupted station never replays pending transmissions at startup.

![saved broadcast and its per-target delivery evidence, using a fixture radio](assets/station-broadcasts.png)

## use the cli

```sh
meshcord schedule targets --radio <radio-key>
meshcord schedule list
meshcord schedule save 1 broadcast.json --expect 0
meshcord schedule history 1
```

copy the receiver key and target key from the station. a daily definition file looks like this.

```json
{
  "label": "evening check-in",
  "text": "evening check-in",
  "enabled": false,
  "rule": { "interval": "daily", "timeOfDayMin": 1080 },
  "targets": [
    {
      "radio_id": "<full receiver key>",
      "kind": "channel",
      "key": "<full channel fingerprint>",
      "enabled": true
    }
  ]
}
```

`schedule run-now 1 --expect 1` sends the saved message. `schedule clear 1 --expect 1` removes that slot. `schedule switch on --expect 0` arms the policy. use the current slot revision for slot commands and the profile switch revision for policy changes. reusing a command id recovers its original result.

the [clock and two-target fixture](../../src/main/station/schedule.integration.test.ts) exercises the real station, local transport and a simulated meshcore companion. the [desktop workflow](../../e2e/fixtures/station-schedule-desktop.ts) edits a slot, reads it from the cli and verifies exactly one manual transmission.
