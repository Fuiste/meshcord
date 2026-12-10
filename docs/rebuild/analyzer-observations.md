# analyzer observations in channel chat

design proposal for review · experimental

a channel message can reach a listener across town before it reaches your desk. show it in the same conversation and let you reply over your own radio. one chat row can accumulate receipts from several places.

## the chat

- **analyzer only.** keep the sender glyph, text size, hover tools and keyboard actions. soften the ink and glyph and add a small source icon with the label **analyzer only**. keep links, mentions and focus rings legible in every theme. open the label or the usual message info action to see reception details.
- **heard locally.** the first receipt from the selected radio restores the usual chat styling and its local hop watermark. keep the same row, scroll position, selection, reply draft and read state. when the radio heard it first, a later analyzer report only adds a source to details.
- **reception details.** show a row for the selected radio and a row for each reporting analyzer. each source owns its timestamps, observers and measurements. use “no local receipt” before a local capture. distinguish the original sender time from the observer's capture time. show aggregate observer names or counts as such. a signal value belongs to an individual observer only when its capture supports that attribution.
- **reply.** the usual reply action quotes the sender and opens the channel composer. the send affordance identifies the transmitting radio. preserve drafts through source changes and offline periods. sending requires the same connected radio and writable channel as ordinary chat. keep signal reports and local hop or repeat counts dependent on actual local evidence.
- **attention.** default shadow-only arrivals to silent and unbadged. if an unread shadow becomes locally heard, apply the existing channel and mention rules once. if you already read it, keep it read. historical catch-up is quiet. an analyzer sighting of your outbound post belongs on its existing row and leaves the local send receipt untouched.

![simulated meshcord conversation with an analyzer-only message and its reception details](assets/analyzer-shadow-chat.png)

## connect a source

under station settings, open **observation sources**, choose **add analyzer**, then select **cascadia** or enter the url of another compatible corescope deployment. accept a pasted channels-page url as well as the site root. preview site identity, capabilities and available channels before enabling any. bind selected public channels to a specific station radio and channel identity. show live, catching up, last successful contact and offline status independently of the radio connection.

the first adapter supports meshcore public channel text and explicitly selected public hashtag channels. start at connection time. keep the existing conversation usable during feed outages. on reconnect, read an overlapping recent window to recover available events; show a gap if the server's history cannot cover the outage. the source can be paused or removed. keep the receipts already attached to messages, with the source's label.

## cascadia compatibility

cascadia runs corescope. its channel history returns decoded sender and text, original sender time, observation times, observer information and packet identifiers. its packet detail endpoint can supply the raw meshcore frame. the channel selector can be a display label and the reported packet hash uses a different representation from meshcord's internal digest. treat both as provider data. [deployed api specification](https://analyzer.cascadiamesh.org/api/spec) · [corescope channels client](https://github.com/Kpa-clawbot/CoreScope/blob/master/public/channels.js)

treat websocket events as wake-ups for a bounded, coalesced history read when the deployment supports them. use conditional or paced polling where available. version and capability checks belong in the adapter, including a lower request rate after a rate limit. a compatible deployment can use its own hostname. a different analyzer product can implement the same observation interface.

## station architecture

the effect station owns connections, persistence and reconciliation. electron and the cli use the same station api. a radio can receive messages and accept transmit commands. an analyzer can describe a reception. this distinction matters when the radio is unplugged and when more than one radio uses the same analyzer.

1. **source adapter.** a scoped effect service discovers channels and yields bounded batches of typed observations. a corescope adapter owns its schema decoders, polling or stream subscription, reconnect backoff, history window and optional raw-packet lookup. cancellation on disable/profile shutdown closes the connection. keep network io and retries outside sqlite transactions. accept bounded, validated fields and render external text through the normal escaped chat path. an observer report cannot trigger a radio command or a network media download.
2. **channel binding.** map a source channel to an existing local radio conversation and full channel fingerprint. verify public/hashtag identity locally against the selected channel and, when available, the group packet using the locally derived public key. unsupported, ambiguous or changed bindings require review. never send channel secrets, private channel inventory, radio credentials or message drafts to an analyzer.
3. **local transaction.** retain the canonical message and its stable id. record source-specific observations separately, including source id, observation id, evidence, capture time, and nullable measurements. persist a source checkpoint or window watermark alongside the observations it covers. scope idempotency to the provider instance and its observations. the same feed can inform two radios with different local receipt states.
4. **reconciliation.** prefer the full digest of the encrypted group payload, excluding mutable route and hop bytes, within the mapped channel. meshcord already computes it for standard channel inbox frames and outgoing posts. verify a decoded-only match only when the original timestamp, sender, exact text and text type are wire-faithful and uniquely identify a candidate in that binding. never merge on similar text, display name, a nearby capture time or a short provider hash alone. leave ambiguous observations unresolved. native reply and reaction targets require the original wire fields; offer an ordinary text quote if a future adapter cannot supply them. [existing radio digest](../../src/main/station/meshcoreSession.ts) · [group-frame decoder](../../src/main/station/meshcoreRepeat.ts) · [meshcore group codec](../../src/shared/meshcoreGroupText.ts)
5. **projection.** publish one message-created event when the row first appears. emit a message-updated event when a source adds evidence. local receive side effects run exactly once on the first qualifying radio receipt, including when an analyzer inserted the row first. keep remote activity out of RF statistics, relay counts, delivery acknowledgments, incident actions and automatic media requests. use the original first-seen sequence for chat order. [station store](../../src/main/station/store.ts) · [message timeline](../../src/main/station/messageTimeline.ts)

## approval and verification

the prototype uses fictional traffic and an illustrative radio. approval covers a first adapter and the chat, source settings and cli access described above. verify the implementation with a disposable station, a simulated companion and two independent analyzer fixtures:

- analyzer first, radio first, own-send echo, two analyzers and duplicate or out-of-order events all preserve one canonical row when identity is proven.
- repeated short text, two same-named channels, ambiguous senders, slot reuse, clock skew and changed bindings never merge unrelated messages.
- a restart between ingestion and checkpointing, a truncated catch-up window and a radio disconnect preserve history, drafts and honest source status.
- reply and info work by mouse and keyboard on a shadow, after promotion, and with the radio offline. no duplicate alerts or analyzer-triggered transmissions occur. test dark, light and high-contrast themes.
