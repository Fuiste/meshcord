# meshcord guide

meshcord is a desktop chat app for meshcore radios. use **chat** for channels, direct messages, rooms and boards. **network** lists stations your radio knows about. **map** shows stations that have reported a position.

## start here

1. [install the windows preview](../README.md#getting-started). on first launch, choose **open offline** to explore, **choose a radio** to connect a companion, or **import cascadia profile** to bring over existing history.
2. [connect a meshcore companion](meshcore.md). close its connection in any other client, then select bluetooth, usb serial or tcp in meshcord.
3. [send a message](../README.md#using-meshcord). the same guide covers retrying a channel message, joining a board and sharing a photo or voice clip.

## find a guide

| i want to…                                   | open                                                    |
| -------------------------------------------- | ------------------------------------------------------- |
| understand message status, replies or drafts | [chat and messaging](chat.md)                           |
| find a station or download map tiles         | [maps and offline maps](maps.md)                        |
| get a radio connected again                  | [meshcore troubleshooting](troubleshooting-meshcore.md) |
| change preferences or look up a shortcut     | [settings and shortcuts](settings.md)                   |
| update a radio or configure a tak gateway    | [device firmware](firmware.md) · [tak gateway](tak.md)  |

## develop meshcord

the [client/server rebuild wiki](rebuild/index.md) covers the standalone station, desktop and cli onboarding, themes, spectrum, feature coverage and release checks.

start with [building meshcord](meshcord-build.md) to run the app and its desktop tests. the [architecture](meshcord-architecture.md) covers the electron and effect services. the [meshcore feature checklist](meshcord-parity.md) maps the cascadia baseline to working screens, tests and outstanding hardware checks.

the [firmware flasher](development/firmware-flash.md) and [tak gateway](development/tak.md) have separate engineering references. the [meshtastic guide](meshtastic.md) documents upstream mesh client.
