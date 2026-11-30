---
hide:
  - navigation
---

# meshcord

meshcord is a chat-first meshcore desktop app. channels, dms, rooms and radio boards share a conversation sidebar. network and map stay one click away.

[download the windows x64 preview](https://github.com/Fuiste/meshcord/releases/download/meshcord-v1.0.0-preview.1/meshcord-Setup-1.0.0.exe){ .md-button .md-button--primary }
[getting started](install.md){ .md-button }
[meshcore feature parity](meshcord-parity.md){ .md-button }
[build from source](meshcord-build.md){ .md-button }

![meshcord chat workspace with a synthetic meshcore companion](images/meshcord-workspace.png)

## first launch

choose a radio to connect over bluetooth, usb serial or tcp. open offline to explore the workspace and read saved history. if you already use cascadia, the import button opens a native folder picker for your existing profile. meshcord keeps its own local data.

## radio workflows

open a channel or dm from chat. a manual re-send appears for an eligible broadcast after a full listening interval with no matched repeat. open a board to browse indexed posts and send a reply to its host. compatible mediamesh companions can exchange photo and voice attachments. the feature guide covers the radio requirements. [radio workflows](features.md)

network opens the contact directory and repeater tools. map shows known positions. all tools opens the complete meshcore panel list, including connection, diagnostics, telemetry and settings.

## operator guides

- [meshcore setup](meshcore.md) · [chat and messaging](chat.md) · [settings and shortcuts](settings.md)
- [maps and offline tiles](maps.md) · [tak gateway](tak.md) · [device firmware](firmware.md)

## contributor references

- [meshcord architecture](meshcord-architecture.md) · [firmware flasher internals](development/firmware-flash.md) · [tak gateway internals](development/tak.md)
- [upstream mesh client meshtastic guide](meshtastic.md) · [credits](credits.md)
