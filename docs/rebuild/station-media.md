# photo and voice in station chat

photos appear in the conversation where they were announced. open **attachments** to browse the gallery, send media, or check the companion's radio2 route. an active route means the local companion can transmit media on radio2. a reachable sender or another station holding the photo still has to reply.

## send an attachment

choose **attach photo or voice** for an existing image or audio file, or **record voice** to use your microphone. clips can be up to 20 seconds. choose how long the station should answer requests for the attachment, then keep the station and companion connected during that period. closing the desktop window leaves a running headless station available.

publishing sends a small chat announcement. when somebody requests the attachment, the station sends the encoded packets over the verified media route. the serving period defaults to seven days. after it expires the local copy can still be opened. an announcement in a direct chat uses normal meshcore direct messaging, but its media packets travel **unencrypted**. sending or fetching direct media requires explicit consent.

## receive and resume

choose **download photo** in chat and watch the packet count. the picture appears in place when all parts arrive. a request can reach the radio and still receive no reply. choose **retry** if nothing arrived or **resume** if some packets came through. both keep the parts already saved, even after a station restart, and ask for the missing ones. completed photos open from the local cache with the radio disconnected. voice clips use the attachment player.

in a channel, open **attachments** beside the message composer and select **auto-download new photos in this channel** to request new offers while the station and radio are connected. if an automatic request goes quiet for 90 seconds, meshcord can retry it once while the offer is fresh, even if the first request received nothing. each retry asks for missing parts using a fresh packet that repeaters can forward. existing posts and imported history stay out of the automatic queue. the station can also collect packets it overhears for a known channel photo when another listener requests it. direct media still requires explicit consent.

## use the cli

use the same station profile as the desktop. get the conversation id from `meshcord chat list` and the attachment id from `meshcord media list`. if multiple companions are available, supply the full public key with `--radio` when transmitting.

```sh
meshcord media route --radio <public-key>
meshcord media list <conversation>
meshcord media auto-download <conversation> on --radio <public-key>
meshcord media fetch <artifact> --command-id fetch-001
meshcord media get <artifact>
meshcord media export <artifact> saved.json
meshcord media publish <conversation> saved.json --serve-days 3 --command-id share-001
```

`media get` includes a `reception` list for newly received parts. each entry gives the zero-based packet index, arrival time in unix milliseconds, signal-to-noise ratio in db, and the receiving radio profile when the firmware identifies it. older cached parts still count toward completion.

export creates a new portable file and preserves an existing destination. publish also accepts encoded av1 obus with `--kind photo --measure <width/height-times-100>` and codec2 frames with `--kind voice --mode <0–6> --measure <seconds>`. for direct transfers add `--allow-cleartext` after considering who can receive the transmission. supplying the same command id and payload recovers the previous result. use a fresh id when requesting missing packets again.

## verification

direct media can go to a chat contact or a room where the current radio session has write access. leaving a room stops further packets in an active transfer. repeater administrator credentials only grant management access. the station checks the destination again before handing an announcement or payload to the companion.

the station integration fixture exercises route refusal, command replay, serving a published photo, a transfer interrupted by station restart and offline retrieval. the desktop fixture exercises a received voice announcement, a fetch and decoding through the bundled codec2 worker. qualifying interoperability on physical companions requires an independent receiver and a radio2-only route. [release verification](verification.md)
