# move an existing profile

close the donor application and make a private copy of its entire profile folder first. keep this backup for rollback. start a new station profile in v2, then select the original donor folder containing `mesh-client.db`. both cascadia and the previous meshcord desktop use this layout. the desktop’s profile transfer panel previews the archive, shows counts per radio, and asks you to confirm before applying.

on windows, type `%APPDATA%` into file explorer’s address bar. look in the old app’s folder for `mesh-client.db`, or search that location for the filename if you used a different install. choose the folder that contains the database, not the file itself. for an existing v2 station preview, keep the same station profile when upgrading. [installation options](../install.md)

## terminal

with a running station, the client reads the donor in an isolated process and uploads a capture over the authenticated local connection. exporting streams a consistent sqlite snapshot to the filename you choose. the client verifies the byte count and sha256 before publishing the file. transfers support up to 4 gib. a canceled download leaves an existing destination intact.

start the station in one terminal.

```powershell
meshcord serve --profile field
```

in a second powershell window, replace the sample paths with your donor directory and a new backup filename. inspect the preview before running the apply command.

```powershell
$capture = meshcord profile preview 'c:\mesh\old-profile' --profile field --json | ConvertFrom-Json
$capture | ConvertTo-Json -Depth 5
```

```powershell
meshcord profile apply $capture.capture_id --digest $capture.digest --profile field --json
meshcord profile archive --kind messages --limit 50 --profile field
meshcord profile archive --kind outbox --profile field
meshcord profile archive --kind conflicts --profile field
meshcord profile export 'c:\mesh\field-backup.sqlite' --profile field --json
```

for a large board cache, run `meshcord profile archive --kind board_cache --index --profile field`. the index lists a short preview and the full size in bytes. use its sequence number with `meshcord profile record <seq> --profile field` to stream the complete json. add `--kind conflicts` when reading a conflict. the desktop offers **save full record** on truncated previews.

preview reads committed sqlite data, including its write-ahead log, and the supported board, draft and preference keys in chromium local storage. it opens working copies in a private staging folder. changes during a copy or an outstanding rollback journal require a new preview after the donor closes. inspect `counts`, `scopes` and `warnings` before applying. the server accepts only the capture id and digest. file paths stay on the client machine hosting the selected station.

apply copies a capture in restartable batches, verifies the staged digest and publishes the archive, history and receipt in one station transaction. after a station restart, run apply again with the same capture and digest. repeating a command or a capture returns its receipt. a new preview from the same donor directory adds new records, counts identical ones, and archives conflicting revisions. the original archive row remains accessible. the path identifies the source, so moving the donor creates a separate source. archive pages use the returned `next` with `--after`.

| data                    | where it goes                                                                                                                                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| channel history         | a verified receiver and a unique matching channel identity combine imported and radio traffic in one chronological conversation, even when slots moved. unmatched history keeps a read-only entry.                                                          |
| direct and room history | a full peer key must match the historical contact id. new offline threads can show this evidence. if the station already has a live timeline for that peer, browse the older records in the archive.                                                        |
| contacts and positions  | network and map show the donor’s saved nodes for each identified receiver, including nicknames and known positions. open a node to see its details and manage local favorites. the latest radio inventory determines which peers can receive a direct send. |
| unread and drafts       | a watermark or draft can move into a uniquely matched conversation. ambiguous slot-only values remain in the archive.                                                                                                                                       |
| boards                  | scoped cc1 hosts, cached pages and original write request ids are retained. a pending write becomes unconfirmed and needs an explicit retry.                                                                                                                |
| media and outbox        | supported announcement envelopes appear alongside scoped messages. the donor keeps its external cached media bytes. outbox rows and transmission evidence are passive archive records.                                                                      |

rows with unknown receiver ownership, including collisions between folded legacy ids, remain accessible in the archive. import acquires no radio, registers no endpoint, and schedules no transmissions. connect a companion separately when ready.

the sidebar, search and cli use the same merged thread. a reply goes through the current verified radio slot. the station keeps original message ids, read positions, drafts and delivery records. closing the desktop or restarting the station preserves the association. if the radio changes keys or has multiple matching slots, the imported history becomes a separate read-only entry again.

unmatched imports carry `(imported)` in their titles. a name mentioned in the same receiver’s group history can identify a retired public hashtag channel by its digest. channels without a verified name keep their slot number. upgrading an existing station can match standard public channels offline. reconnect the original radio to verify its private channels.

## backup and rollback

export produces one self-contained sqlite backup of the running station, checks its integrity, and returns a sha256 and byte count. choose a new filename on a local filesystem with hard-link support. existing destinations are protected. restrict access to the backup because it contains chat, coordinates, boards, cached media, and device settings.

to rehearse recovery, create a separate empty station profile, stop its server, and place the verified export there as `station.sqlite`. open it with a compatible meshcord version. check sample conversations, pending operations and board caches before connecting any radio. keep the original cascadia directory for rollback to its original application.

before upgrading from v2.1, run `meshcord profile export` with v2.1 as shown above and keep its reported sha256. the upgrade migrates the database to schema 29. to return to v2.1, verify the pre-upgrade file with `Get-FileHash`, then restore it under a separate profile using the steps above. the restored profile reflects the time of export. keep the upgraded profile to retain later activity. [packaged upgrade and restore rehearsal](../../scripts/check-station-v21.mjs)

the packaged 1.1.1 rollback fixture created a channel conversation and draft through the old desktop, made a backup, then imported five records through the rebuilt cli. it verified the donor database digest, reopened the backup in 1.1.1, and read both the original conversation and the unsent draft. the rebuild had zero registered radios throughout. [repeat the fixture](../../scripts/check-station-rollback.mjs)

the offline map pack is a separate file; retain the original mbtiles when backing up a station. saved room passwords use windows user encryption and stay outside the database export. after restoring into another profile, open the room and enter its password again.
