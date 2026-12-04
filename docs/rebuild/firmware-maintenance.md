# firmware maintenance

meshcord can back up a connected companion's identity before recovery. a profile export preserves conversations and board data. the identity backup uses a separate, windows-user-encrypted file. [identity backup and restore](radio-identity.md) · [profile migration](profile-migration.md)

## what a station can identify

| evidence                                  | what it identifies                                                                              | limitation                                                             |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| meshcore public key                       | the connected companion's current network identity                                              | a reset can replace that key                                           |
| meshcore device info                      | the model and firmware reported by the running application                                      | the application supplied the model string                              |
| heltec esp32-s3 boot rom and image header | chip family and flash layout                                                                    | v4 oled and tft use different assets on the same chip family           |
| rak4631 uf2 bootloader                    | the mounted bootloader reports its board id, version and installed softdevice in `INFO_UF2.TXT` | some older devices report a generic feather id                         |
| release asset sha-256                     | the selected bytes match one published file                                                     | the release must also identify the board, companion role and transport |

heltec's firmware chooses the oled/tft label at compile time and distinguishes the v4.3 radio front end at runtime. the official flasher catalogs separate oled and tft builds. meshcord should display both the reported model and the selected filename before handing off recovery. [heltec board implementation](https://github.com/meshcore-dev/MeshCore/blob/main/variants/heltec_v4/HeltecV4Board.cpp) · [official firmware catalog](https://github.com/meshcore-dev/flasher.meshcore.io/blob/main/config.json)

## rak4631 application updates

open **manage radio → inspect firmware image** or run `meshcord firmware inspect <release-file>`. both check the same pinned release metadata. the desktop also compares the reported model to the selected asset. the cli can inspect a file offline. `meshcord firmware bootloader <path-to-INFO_UF2.TXT>` checks an explicitly selected rak4631 bootloader description.

the official companion v1.19.0 release provides two application-only uf2 files for the rak4631. the digest in each release asset record matched the downloaded file. reading every block yielded the following map. end addresses are exclusive. [companion v1.19.0](https://github.com/meshcore-dev/MeshCore/releases/tag/companion-v1.19.0) · [uf2 format](https://github.com/microsoft/uf2)

| transport | bytes on disk | application address range | sha-256                                                            |
| --------- | ------------: | ------------------------- | ------------------------------------------------------------------ |
| usb       |     1,005,056 | `0x26000–0xa0b00`         | `bf5805dcd110494be295e88e3163104d802261455cdc882d3c586fad85ad49c8` |
| bluetooth |     1,023,488 | `0x26000–0xa2f00`         | `da696259c5aa1c041948320559aeaa40759568603674e54ca1670ebe039183e2` |

both assets contain consecutive 256-byte payloads and declare the nrf52840 uf2 family `0xada52840`. before enabling an in-app write, bind the selected removable usb volume to the intended device, read its bootloader metadata again immediately before transfer, and require the expected board id, bootloader version, softdevice, exact asset digest and address range. the manufacturer's board id is `WisBlock-RAK4631-Board`. its documented factory bootloader uses s140 6.1.1. a generic feather id needs the manufacturer's recovery procedure. [rak bootloader guide](https://github.com/RAKWireless/WisBlock/tree/master/bootloader/RAK4630) · [rak bootloader identification](https://forum.rakwireless.com/t/rak4631-current-bootloader-version/4720)

## handoff and verification

for heltec v3 and v4, the inspector recognizes the v1.19.0 usb and bluetooth merged images. it checks both esp32-s3 image headers, the partition addresses and sizes, and the digest against the exact release asset. v3 images describe 8 mib of flash. v4 oled and tft images both describe 16 mib and share a partition layout, so the specific release digest and reported display variant matter. the six published files passed those checks offline. use the official flasher for the write. installing standard companion firmware on a mediamesh companion may remove the vendor's second-radio commands. [official companion assets](https://github.com/meshcore-dev/MeshCore/releases/tag/companion-v1.19.0) · [meshcore flasher](https://flasher.meshcore.io/)

the rak4631 companion reports its board as `RAK 4631`. the upstream nrf usb application and uf2 bootloader both build their 16-digit usb serial from the chip's factory device id. a station-controlled update should capture that serial while the registered companion is connected, compare it with the usb parent of the selected bootloader volume, and address the volume by its guid at transfer time. windows can generate a different container id across modes because its calculation includes the usb product id. the drive letter alone identifies a mount point. [meshcore board identity](https://github.com/meshcore-dev/MeshCore/blob/main/variants/rak4631/RAK4631Board.h) · [application usb serial](https://github.com/adafruit/Adafruit_TinyUSB_Arduino/blob/master/src/arduino/ports/nrf/Adafruit_TinyUSB_nrf.cpp) · [bootloader usb serial](https://github.com/adafruit/Adafruit_nRF52_Bootloader/blob/master/src/usb/usb_desc.c) · [windows usb container ids](https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/usb-containerids-in-windows)

for operator-led recovery, identify the exact board and display variant, back up the identity, then disconnect it in meshcord to release the port. use the manufacturer's or meshcore's flasher and select the companion role and intended transport. reconnect in meshcord and verify the full public key, reported firmware, channel assignments and reception. if the key changed, inspect the registered device before restoring its saved identity. [official meshcore flasher](https://flasher.meshcore.io/) · [identity recovery](radio-identity.md)

qualification on a physical board includes bootloader entry, stable device selection across re-enumeration, retained identity and settings after the write, user-visible recovery after interruption, and reception on the updated companion. file inspection and simulated usb transfers can verify individual protocol and storage paths. physical behavior requires bench evidence.
