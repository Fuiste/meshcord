# meshcord

meshcord puts your local meshcore radio network in a desktop chat window. pick a channel, reply to a neighbor, or open a message to see which repeaters your radio heard. switch to the map to find a node or check the latest reading from a repeater you look after.

[download for windows x64](https://github.com/Fuiste/meshcord/releases/download/v2.2.0/meshcord-2.2.0-win-x64-setup.exe) · [see the visual demo](https://fuiste.github.io/meshcord/) · [portable cli](https://github.com/Fuiste/meshcord/releases/download/v2.2.0/meshcord-cli-2.2.0-win-x64.zip) · [release notes and checksums](https://github.com/Fuiste/meshcord/releases/tag/v2.2.0)

![meshcord channel chat with the conversation list, message timeline and composer](docs/rebuild/assets/station-chat.png)

## from a new radio to a first message

1. use a radio running **meshcore companion** firmware. the companion is the radio that connects your computer to the mesh. if you bought a bare board, the [setup guide](docs/install.md#prepare-your-radio) covers choosing firmware for your board and connection.
2. run the windows installer, open **meshcord 2**, leave the profile set to `default`, and choose **open station**.
3. for a usb companion, plug in a data cable. under **radios**, select **find serial ports**, choose the radio, then **add usb companion → connect**. if another app has it open, disconnect it there first. bluetooth and tcp companions have their own [connection steps](docs/install.md#connect-it-to-windows).
4. check that the radio uses your local mesh’s tuning. open **chat → public**, send a short hello, and ask a nearby operator to reply. a heard repeat tells you a relay retransmitted your message. a reply tells you someone read it.

## what makes it different

your radio carries the conversation over the air. a small program on your pc, the **station**, keeps the radio connected and saves the messages it hears. close the desktop and the station keeps listening while the computer is awake. reopen it or use the cli with the same profile to see the same history and send receipts.

- **see what your radio missed.** connect a regional analyzer to see public messages heard by other receivers. they appear dimmed until your radio hears them too. replies always go through your own radio. [observation sources](docs/rebuild/analyzer-observations.md#connect-a-source)
- **follow the network behind the chat.** open a node from the map, trace a repeater path, or watch its battery and sensor history. add a regional map pack for street detail offline. [nodes and maps](docs/rebuild/station-contacts.md) · [repeaters](docs/rebuild/station-repeaters.md)
- **keep more than a transcript.** read cached board discussions, or download photos inline on a compatible mediamesh route. interrupted photo downloads can resume. [boards](docs/rebuild/station-desktop.md#use-a-board) · [mediamesh](docs/rebuild/station-media.md)

already using another meshcore app? start with the same companion and its configured channels. if you have a cascadia or meshcord 1.x database, you can also preview an optional history import. [switching apps](docs/install.md#switching-from-another-app)

[operator guide](docs/rebuild/index.md) · [cli quick start](docs/rebuild/station-preview.md) · [architecture](ARCHITECTURE.md) · [build and contribute](CONTRIBUTING.md) · [credits](docs/credits.md) · [gpl-3.0-or-later](LICENSE)
