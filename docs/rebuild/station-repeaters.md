# manage a repeater

open **network**, select a repeater contact and look under **repeater management**. check its full public key. log in with a guest or administrator credential. the returned role controls which actions appear. the companion releases its local grant on disconnect.

**request status** asks for the remote battery, uptime, queues, packet counters and signal readings. **request telemetry** asks for sensor records. firmware and access permissions determine which fields the repeater returns. the station records receipt time and identifies partial sensor payloads.

administrator access enables **inspect setting** for the name, firmware version, radio parameters, transmit power, repeat mode, flood limit, loop detection and neighbours. the selected firmware must implement the control. to edit the name, flood limit or loop detection, inspect the field, enter the new value and choose **apply repeater setting**. the station reads the value from the repeater before and after the write.

**discover route** requests the outbound and return relay paths. **discover and trace path** discovers both paths and sends one round-trip probe along them. it shows each hop’s snr and the return snr at your companion. each request uses airtime. closing the inspector during discovery cancels the follow-up probe. status, telemetry, discovered paths and traces stay visible together while this inspector is open. relay hashes can collide and represent only the reported route.

use **query public regions** to ask the selected repeater which public scopes it allows. this uses airtime and requires a known direct route. for a multi-hop repeater, discover its return route first. the result belongs to the radio, peer and operation that requested it. firmware must return the matching request tag. use a returned name such as `#valley` in the channel composer.

## cli

```sh
meshcord repeater list --radio <radio>
meshcord repeater regions <peer> --radio <radio>
meshcord repeater login <peer> --radio <radio> --password-stdin
meshcord repeater status <peer> --radio <radio>
meshcord repeater telemetry <peer> --radio <radio>
meshcord repeater discover <peer> --radio <radio>
meshcord repeater trace <peer> --radio <radio>
meshcord repeater get <peer> name --radio <radio>
meshcord repeater operation <operation-id>
meshcord repeater set <peer> name 'evening ridge' --radio <radio> --expect <revision>
meshcord repeater logout <peer> --radio <radio>
```

provide the login password through standard input or omit `--password-stdin` to try guest access. every radio action returns a durable operation id. inspect its result before retrying. repeat a command id to retrieve its original receipt.

room login and repeater requests share the companion’s pending remote request slot. the station checks the selected contact against its full on-radio identity, matches the six-byte source prefix on replies and correlates remote cli replies using the firmware’s two-character tag. after an untagged status or telemetry timeout, reconnect the companion before issuing that same request again.

the isolated fixture exercises two access levels, wrong-password denial, unrelated reply prefixes, voltage and temperature decoding, a stale setting revision and duplicate command ids. physical repeater qualification is pending. [companion command handlers](https://github.com/meshcore-dev/MeshCore/blob/main/examples/companion_radio/MyMesh.cpp) · [repeater access and remote cli](https://github.com/meshcore-dev/MeshCore/blob/main/examples/simple_repeater/MyMesh.cpp)
