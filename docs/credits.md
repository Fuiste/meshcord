# credits

meshcord grew out of [mesh client cascadia](https://github.com/Fuiste/mesh-client) and [mesh client](https://github.com/Colorado-Mesh/mesh-client). the following authors and contributors are credited for that earlier work. the [original credits](https://github.com/Fuiste/meshcord/blob/095e5dfae136dc7344304ea06ed01290b0d5e0f3/docs/credits.md) preserve the previous app’s full acknowledgements.

## Authors

**[Joey (NV0N)](https://github.com/rinchen)** created the original [Meshtastic Mac Client](https://github.com/Colorado-Mesh/meshtastic_mac_client): a Python/PyQt6 desktop app for macOS. Driven by the lack of native, BLE-capable options for macOS, Joey initially shared the tool with the Colorado Meshtastic community. As interest grew, he matured the app by integrating MeshCore and Reticulum support to meet expanding user needs.

**[M3SHGH0ST](https://github.com/cj-vana)** has made significant contributions to mesh-client (more than 100,000 lines of code), spanning core product work across the Electron app and related systems.

### Contributors

- [dude.eth](https://github.com/defidude) - Ported the concept to Electron, enabling cross-platform support across Mac, Linux, and Windows
- megabear - KD5IHC created the icon
- [Soord](https://github.com/soord)
- [WB3IHY](https://github.com/WB3IHY)
- [Letark](https://github.com/Letark) - Apple code signing & notarization CI
- FuzzyChaos (ADL) - Donation for devices
- [M0Rf30](https://github.com/M0Rf30) - Flatpak Electron packaging
- [ashortgrayble](https://github.com/ashortgrayble) - Colorado Mesh style guide (color scales, type, radius and elevation)
- [W0RMT](https://github.com/RobertMTalbot)
- [cappuccinocosmico](https://github.com/cappuccinocosmico/) - NixOS and Nix Flake Packaging

## Colorado Mesh

Thanks to the [Colorado Mesh](https://coloradomesh.org) community for fostering open-source Meshtastic, MeshCore, and Reticulum development in Colorado.

## v2 acknowledgements

- the meshcore project documents the companion protocol used for radio connections. [meshcore](https://github.com/meshcore-dev/MeshCore)
- the incident engine adapts the mesh emergency communication protocol app under gplv3. its english language data is licensed under cc by 4.0 and its freetext conventions follow mecp 1.4.1. [mecp app](https://github.com/mecp-org/mecp-app) · [mecp protocol](https://github.com/mecp-org/MECP) · [english language data](../src/shared/mecp/languages/en.json) · [cc by 4.0](https://creativecommons.org/licenses/by/4.0/)
- codec2 supplies the voice encoder and decoder. the bundled wasm and javascript retain their lgpl-2.1 license and corresponding-source build instructions. [codec2 attribution](../src/renderer/public/meshcord-codec/README.md)
- natural earth provides the public-domain land, lakes and place data for the offline world overview. [natural earth](https://www.naturalearthdata.com/about/terms-of-use/)

[application license](../LICENSE) · [third-party notices in the release](third-party-licenses.md)
