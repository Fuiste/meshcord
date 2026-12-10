# see what other receivers heard

a regional analyzer is a website that collects packets from meshcore receivers. if a neighbor across town hears a public message that your radio misses, meshcord can show it in the same channel. this feature is optional and needs internet access.

## connect a source

1. connect your companion and check that the public channel you want to follow is already in **chat**.
2. open **all tools → observation sources → add analyzer**. choose **cascadia mesh** if that network covers your area. elsewhere choose **custom corescope instance** and paste your regional analyzer’s public https address. the site root and its `#/channels` link both work.
3. select your **local radio**, then **preview channels**. meshcord offers the public and hashtag channels it can match to that radio. if a channel is missing, check that it exists on both the radio and the analyzer. private channels and direct conversations stay local.
4. select the channels you want and choose **save source**. return to **chat**. in **observation sources** you can check the last successful contact, edit your channel selection, pause collection or remove the source. removing it keeps receipts already attached to messages.

## read the chat

a dimmed message marked **analyzer only** was seen elsewhere. select the label to see where and when. **no local receipt** means your radio hasn’t heard that message. if it does, the same row returns to its usual styling. if your radio heard it first, an analyzer report adds detail to the existing row.

reply as you would to any channel message. your connected companion transmits the reply. analyzer-only arrivals are silent, and only a local radio receipt supplies local hop counts or a signal acknowledgement. an analyzer outage can leave gaps in the feed. messages from your radio continue to appear.

![an analyzer-only channel message with reception details](assets/analyzer-shadow-chat.png)

## cascadia compatibility

cascadia runs corescope. its channel history returns decoded sender and text, original sender time, observation times, observer information and packet identifiers. its packet detail endpoint can supply the raw meshcore frame. the channel selector can be a display label and the reported packet hash uses a different representation from meshcord's internal digest. treat both as provider data. [deployed api specification](https://analyzer.cascadiamesh.org/api/spec) · [corescope channels client](https://github.com/Kpa-clawbot/CoreScope/blob/master/public/channels.js)

treat websocket events as wake-ups for a bounded, coalesced history read when the deployment supports them. use conditional or paced polling where available. version and capability checks belong in the adapter, including a lower request rate after a rate limit. a compatible deployment can use its own hostname. a different analyzer product can implement the same observation interface.

## station architecture and design notes

the effect station owns connections, persistence and reconciliation. electron and the cli use the same station api. a radio can receive messages and accept transmit commands. an analyzer can describe a reception. this distinction matters when the radio is unplugged and when more than one radio uses the same analyzer.

1. **source adapter.** a scoped effect service discovers channels and yields bounded batches of typed observations. a corescope adapter owns its schema decoders, polling or stream subscription, reconnect backoff, history window and optional raw-packet lookup. cancellation on disable/profile shutdown closes the connection. keep network io and retries outside sqlite transactions. accept bounded, validated fields and render external text through the normal escaped chat path. an observer report cannot trigger a radio command or a network media download.
2. **channel binding.** map a source channel to an existing local radio conversation and full channel fingerprint. verify public/hashtag identity locally against the selected channel and, when available, the group packet using the locally derived public key. unsupported, ambiguous or changed bindings require review. never send channel secrets, private channel inventory, radio credentials or message drafts to an analyzer.
3. **local transaction.** retain the canonical message and its stable id. record source-specific observations separately, including source id, observation id, evidence, capture time, and nullable measurements. persist a source checkpoint or window watermark alongside the observations it covers. scope idempotency to the provider instance and its observations. the same feed can inform two radios with different local receipt states.
4. **reconciliation.** prefer the full digest of the encrypted group payload, excluding mutable route and hop bytes, within the mapped channel. meshcord already computes it for standard channel inbox frames and outgoing posts. verify a decoded-only match only when the original timestamp, sender, exact text and text type are wire-faithful and uniquely identify a candidate in that binding. never merge on similar text, display name, a nearby capture time or a short provider hash alone. leave ambiguous observations unresolved. native reply and reaction targets require the original wire fields; offer an ordinary text quote if a future adapter cannot supply them. [existing radio digest](../../src/main/station/meshcoreSession.ts) · [group-frame decoder](../../src/main/station/meshcoreRepeat.ts) · [meshcore group codec](../../src/shared/meshcoreGroupText.ts)
5. **projection.** publish one message-created event when the row first appears. emit a message-updated event when a source adds evidence. local receive side effects run exactly once on the first qualifying radio receipt, including when an analyzer inserted the row first. keep remote activity out of RF statistics, relay counts, delivery acknowledgments, incident actions and automatic media requests. use the original first-seen sequence for chat order. [station store](../../src/main/station/store.ts) · [message timeline](../../src/main/station/messageTimeline.ts)

## original design verification criteria

the original design called for the following checks with a disposable station, a simulated companion and independent analyzer fixtures.

- analyzer first, radio first, own-send echo, two analyzers and duplicate or out-of-order events all preserve one canonical row when identity is proven.
- repeated short text, two same-named channels, ambiguous senders, slot reuse, clock skew and changed bindings never merge unrelated messages.
- a restart between ingestion and checkpointing, a truncated catch-up window and a radio disconnect preserve history, drafts and honest source status.
- reply and info work by mouse and keyboard on a shadow, after promotion, and with the radio offline. no duplicate alerts or analyzer-triggered transmissions occur. test dark, light and high-contrast themes.
