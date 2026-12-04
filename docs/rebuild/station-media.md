# photo and voice in station chat

open a channel or direct chat and choose **attachments**. choose **check radio2** to read the companion's current settings. a supported companion must report a transmit-capable second-radio profile, active media routing on radio2, and cross-radio forwarding off. a stock companion can still carry chat and show received offers.

## send an attachment

choose **attach photo or voice** for an existing image or audio file, or **record voice** to use your microphone. clips can be up to 20 seconds. choose how long the station should answer requests for the attachment, then keep the station and companion connected during that period. closing the desktop window leaves a running headless station available.

publishing sends a small chat announcement. when somebody requests the attachment, the station sends the encoded packets over the verified media route. the serving period defaults to seven days. after it expires the local copy can still be opened. an announcement in a direct chat uses normal meshcore direct messaging, but its media packets travel **unencrypted**. sending or fetching direct media requires explicit consent.

## receive and resume

select the photo or voice clip in the transcript, then **fetch**. the packet counter shows how many distinct parts have arrived. if reception stops, **resume** requests missing packets. a station restart preserves progress. **open** decodes the completed attachment locally and works with the radio disconnected. the station stops a transfer if competing offers or chunks make its identity ambiguous.

## use the cli

use the same station profile as the desktop. get the conversation id from `meshcord chat list` and the attachment id from `meshcord media list`. if multiple companions are available, supply the full public key with `--radio` when transmitting.

```sh
meshcord media route --radio <public-key>
meshcord media list <conversation>
meshcord media fetch <artifact> --command-id fetch-001
meshcord media get <artifact>
meshcord media export <artifact> saved.json
meshcord media publish <conversation> saved.json --serve-days 3 --command-id share-001
```

export creates a new portable file and preserves an existing destination. publish also accepts encoded av1 obus with `--kind photo --measure <width/height-times-100>` and codec2 frames with `--kind voice --mode <0–6> --measure <seconds>`. for direct transfers add `--allow-cleartext` after considering who can receive the transmission. supplying the same command id and payload recovers the previous result. use a fresh id when requesting missing packets again.

## verification

direct media can go to a chat contact or a room where the current radio session has write access. leaving a room stops further packets in an active transfer. repeater administrator credentials only grant management access. the station checks the destination again before handing an announcement or payload to the companion.

the station integration fixture exercises route refusal, command replay, serving a published photo, a transfer interrupted by station restart and offline retrieval. the desktop fixture exercises a received voice announcement, a fetch and decoding through the bundled codec2 worker. qualifying interoperability on physical companions requires an independent receiver and a radio2-only route. [release verification](verification.md)
