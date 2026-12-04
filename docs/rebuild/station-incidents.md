# incident desk

open **incidents**, select a receiver, then choose an open or resolved report. meshcord indexes valid mecp reports received in chat. each report keeps its original conversation, sender, severity, codes, reported coordinates and activity. drill reports are labeled in the list. open the conversation to see the original message.

to originate a report, open its destination in chat and choose **compose incident report**. choose severity and codes, add one line of details and review the encoded text and byte count. **use report as draft** fills the ordinary composer. select **send** when ready. in the cli, `meshcord incident compose 3 D01 --text "exercise at shelter" --json` previews a drill offline. pass its text to `chat send` to transmit.

| action                    | what happens                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| save note                 | records a note for clients of this station.                                                                                                                         |
| acknowledge report        | queues an r01 response on the original conversation. an active beacon gets b02. the activity distinguishes local queuing from a subsequently heard acknowledgement. |
| cancel my beacon          | asks for confirmation before queuing b03 for a beacon originated by this station.                                                                                   |
| resolve locally or reopen | changes the incident on this station. a concurrent change asks you to refresh before editing again.                                                                 |

a reference such as `#valley` links updates from the same sender in the same conversation. an acknowledgement with a reference shared by two open incidents stays in chat until an operator can interpret it. channel sender names are unauthenticated. a cancellation heard from the network stays in the activity for operator review. resolved incidents remain in the archive.

![incident activity and a locally queued acknowledgement in a fixture profile](assets/station-incident.png)

choose **export incident report (.json)** to save one selected report to a new file. it includes the reporter, reference, description, codes, local status, recorded times and any reported position. private desk notes stay in the station timeline. the cli writes the same file with `meshcord incident export <incident-id> <new-file.json> --radio <receiver-key>`.

## terminal

use the full radio public key with `--radio` when working with multiple receivers. `--json` returns structured records. large lists and activity histories return a `next` sequence for `--before`.

```text
meshcord incident list --radio <radio> --json
meshcord incident show <incident> --radio <radio> --json
meshcord incident note <incident> --radio <radio> --text "shelter contacted"
meshcord incident ack <incident> --radio <radio> --command-id <unique-id>
meshcord incident resolve <incident> --radio <radio> --revision <current-revision>
meshcord incident closed --radio <radio> --json
```

reuse the command id after a lost reply to recover the same response attempt. follow its operation id with `meshcord operation get <operation>`. acknowledgement counts describe copies observed by this radio. they cannot establish that a person read a report.

the [station fixture](../../src/main/station/incident.integration.test.ts) exercises a report, note, acknowledgement, stale edit and restart through both client interfaces. the [database fixture](../../src/main/station/incidentBook.test.ts) covers duplicate frames, conflicting references, drills and originator-only beacon cancellation.
