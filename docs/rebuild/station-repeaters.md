# manage a repeater

open **network → contacts** and select a repeater. **overview** shows saved readings, **paths** shows recorded attempts, and **identity** shows the full public key. these views work offline. to request a fresh reading, connect the radio that holds the repeater in its inventory and choose **log in**. leave the password blank to try guest or existing access. the repeater returns your role, and the companion releases the local grant on disconnect.

in **overview**, **request status** asks for the repeater’s battery, uptime, queues, packet counters and signal readings. **request telemetry** asks for its sensor records. the firmware and access grant determine the fields returned. the station timestamps each successful reply and identifies partial sensor payloads. select any saved reading for history, or pin it to the node’s watchlist card. [favorites and readings](station-contacts.md#favorites-and-readings)

## remember a password

under **manage**, enter the repeater password, select **remember on this device**, then choose **log in**. after the repeater accepts it, meshcord saves the password under **admin** or **guest** according to the access the repeater granted. each station profile, companion radio and repeater has its own saved passwords.

next time, choose **log in** beside the saved role. opening the inspector leaves the radio idle. **log out** ends the session. **forget** removes that role’s local password and works offline. if a watchlist entry has lost its contact details, open **overview** to forget its saved passwords.

## paths

under **paths → recorded paths**, choose an attempt to review a previous discovery or trace. a failed attempt keeps its own outcome and can show an earlier completed result of the same kind. older attempts without a recorded time show **time unavailable**.

to read these saved attempts from the cli, run `meshcord node paths <peer> --radio <radio>`.

choose **discover route** to request the outbound and return relays. **discover and trace path** adds a round-trip probe with per-hop snr and the return snr at your companion. each request uses airtime. closing the inspector during discovery cancels the follow-up probe. short relay hashes can match more than one node. a trace without matching route evidence is shown as a recorded round trip.

## administration

under **manage**, choose **inspect neighbors** to see the key prefixes the repeater reports, how recently it heard each neighbor and their signal-to-noise ratios. short prefixes can match multiple nodes. **remote settings** also covers the repeater’s name, firmware version, radio parameters, transmit power, repeat mode, flood limit and loop detection. to change the name, flood limit or loop detection, inspect the field, enter the value and choose **apply repeater setting**. the station checks the prior value and reads the result back.

| control               | what to expect                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **read access list**  | the repeater returns peer key prefixes, reported roles and flags. an empty successful reply means no entries were reported.         |
| **send local advert** | asks the remote repeater to announce itself at zero hops. a positive firmware reply acknowledges the command.                       |
| **sync clock**        | asks the repeater to synchronize its clock using the remote command timestamp. a positive firmware reply acknowledges the command.  |
| **reboot repeater**   | **confirm restart** submits the request and ends the local login. the companion’s acceptance leaves the remote restart unconfirmed. |

these controls require administrator access and compatible repeater firmware.

use **query public regions** to ask the selected repeater which public scopes it allows. this uses airtime and requires a known direct route. for a multi-hop repeater, discover its return route first. the result belongs to the radio, peer and operation that requested it. firmware must return the matching request tag. use a returned name such as `#valley` in the channel composer.

## cli

```sh
meshcord repeater list --radio <radio>
meshcord repeater regions <peer> --radio <radio>
meshcord repeater login <peer> --radio <radio> --password-stdin
meshcord repeater login <peer> --radio <radio> --password-stdin --remember
meshcord repeater saved <peer> --radio <radio>
meshcord repeater login <peer> --radio <radio> --saved --role admin
meshcord repeater forget <peer> --radio <radio> --role guest
meshcord repeater status <peer> --radio <radio>
meshcord repeater telemetry <peer> --radio <radio>
meshcord repeater discover <peer> --radio <radio>
meshcord repeater trace <peer> --radio <radio>
meshcord repeater get <peer> name --radio <radio>
meshcord repeater get <peer> neighbors --radio <radio>
meshcord repeater access-list <peer> --radio <radio>
meshcord repeater advert <peer> --radio <radio>
meshcord repeater sync-clock <peer> --radio <radio>
meshcord repeater reboot <peer> --radio <radio>
meshcord repeater operation <operation-id>
meshcord repeater set <peer> name 'evening ridge' --radio <radio> --expect <revision>
meshcord repeater logout <peer> --radio <radio>
```

provide the login password through standard input or omit `--password-stdin` to try guest access. use `--profile <name>` for a non-default profile. every radio action returns a durable operation id. inspect its result before retrying. remembered and saved sign-ins always create a fresh operation. other commands accept an existing command id to retrieve its original receipt.

room login and repeater requests share the companion’s pending remote request slot. the station checks the selected contact against its full on-radio identity, matches the six-byte source prefix on replies and correlates remote cli replies using the firmware’s two-character tag. after an untagged status or telemetry timeout, reconnect the companion before issuing that same request again.

the isolated fixture exercises two access levels, wrong-password denial, unrelated reply prefixes, voltage and temperature decoding, a stale setting revision and duplicate command ids. physical repeater qualification is pending. [companion command handlers](https://github.com/meshcore-dev/MeshCore/blob/main/examples/companion_radio/MyMesh.cpp) · [repeater access and remote cli](https://github.com/meshcore-dev/MeshCore/blob/main/examples/simple_repeater/MyMesh.cpp)
