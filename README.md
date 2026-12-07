# meshcord

meshcord is a chat-first desktop and command-line client for meshcore radios. the local station owns the radio connection and saves messages while the desktop is closed. open either client with the same profile to see the same conversations, unread counts and send receipts.

[try the visual demo](https://fuiste.github.io/meshcord/) · [download the windows x64 installer](https://github.com/Fuiste/meshcord/releases/download/v2.1.0/meshcord-2.1.0-win-x64-setup.exe) · [portable cli](https://github.com/Fuiste/meshcord/releases/download/v2.1.0/meshcord-cli-2.1.0-win-x64.zip) · [release notes and checksums](https://github.com/Fuiste/meshcord/releases/tag/v2.1.0)

![meshcord channel chat with the conversation list, message timeline and composer](docs/rebuild/assets/station-chat.png)

## your first conversation

1. run the installer, then open **meshcord 2** from the windows start menu. the installer includes the station, desktop, cli and runtime.
2. choose a profile name and select **open station**. a new profile opens **radios**. you can also choose **explore offline** to browse before connecting hardware.
3. release your meshcore companion in any other app. for usb, select **find serial ports** and match the device. for bluetooth, scan and pair the companion. for tcp, enter the radio’s host and port. register the endpoint, select **connect**, and check the radio name and public key.
4. open **chat** and select an existing channel, or use **+** beside **channels** to join one. compose a message and select **send**. open its send details for relay observations or direct acknowledgements. retry requests another transmission.

**switching from meshcord 1.x or cascadia?** back up the old profile, close the old client, and preview the import before connecting the radio. existing station-preview users can keep their v2 profiles and offline map packs through the upgrade. [migration and backup](docs/rebuild/profile-migration.md) · [installation and upgrades](docs/install.md)

## at your station

| task                                                            | where to go                                                                                                                                                    |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| message a contact, mute a channel or check a transmission       | [chat and desktop controls](docs/rebuild/station-desktop.md)                                                                                                   |
| join a room or read a board while offline                       | [rooms](docs/rebuild/station-desktop.md#use-a-room) · [boards](docs/rebuild/station-desktop.md#use-a-board)                                                    |
| exchange a photo or voice clip with compatible firmware         | [mediamesh and radio2](docs/rebuild/station-media.md)                                                                                                          |
| pin node readings, trace a repeater or follow receiver activity | [node watchlist and map](docs/rebuild/station-contacts.md) · [repeaters](docs/rebuild/station-repeaters.md) · [receiver instruments](docs/rebuild/spectrum.md) |
| operate a receiver without a desktop window                     | [cli quick start](docs/rebuild/station-preview.md) · [commands and wire contract](docs/rebuild/clients.md)                                                     |

the map includes an offline world overview. import a raster mbtiles pack for detailed coverage in your region. boards need a compatible host. mediamesh needs a supported radio route; photos and audio on a cleartext route can be heard by other receivers. the desktop download targets windows x64 and connects local clients under one operating-system account. [capabilities and hardware coverage](docs/rebuild/station-coverage.md)

[operator wiki](docs/rebuild/index.md) · [architecture](ARCHITECTURE.md) · [build and contribute](CONTRIBUTING.md) · [credits](docs/credits.md) · [gpl-3.0-or-later](LICENSE)
