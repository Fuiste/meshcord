# friends, team cards and roster

open **network** and choose a receiver. **contacts** includes the companion’s address book and saved nodes recovered from your previous profile. select a node to see its identity, location and radio availability. mark a favorite to keep it in **friends**. opening a friend’s chat uses the full public key on the selected radio.

**team cards** describes people or units. give each card a unit number and callsign, then link contacts from the radios that can reach that person. a contact can belong to one card. choose **on roster** on a link to list it in **roster**. removing a card keeps its underlying radio contacts and their message history.

```text
meshcord friend add <peer-key> --radio <radio>
meshcord friend list --radio <radio> --json
meshcord team save 7 --name cedar --role logistics --revision 0
meshcord team link 7 <peer-key> --radio <radio> --revision 1 --on-roster
meshcord team roster --json
```

a new card uses revision zero. reads return the current revision. supply it when updating a card to avoid overwriting edits from another client. friends, notes and roster edits are local station records.

see the [offline network and map guide](station-contacts.md) and the [two-client fixture](../../src/main/station/incident.integration.test.ts).
