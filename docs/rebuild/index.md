# meshcord operator guide

new radio? start with [your first meshcord conversation](../install.md). already using a meshcore client? [connect your existing companion](../install.md#switching-from-another-app). once your radio is connected, use the guides below to explore what it hears.

| i want to…                                                | guide                                                                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| open a profile, connect a companion and send a message    | [desktop walkthrough](station-desktop.md)                                                                                       |
| run without a desktop window                              | [cli quick start](station-preview.md) · [command reference](clients.md#commands-in-the-current-cli)                             |
| see nearby public messages that my radio missed           | [connect a regional analyzer](analyzer-observations.md#connect-a-source)                                                        |
| join a room, enroll a board or share media                | [rooms and boards](station-desktop.md) · [mediamesh](station-media.md)                                                          |
| find nodes or bring a regional map offline                | [contacts and map packs](station-contacts.md) · [friends and teams](station-directory.md)                                       |
| inspect a repeater, trace a route or view signal readings | [repeaters](station-repeaters.md) · [spectrum and receiver activity](spectrum.md)                                               |
| change radio settings or recover an identity              | [channels and settings](station-radio-settings.md) · [identity backup](radio-identity.md) · [firmware](firmware-maintenance.md) |
| handle incident reports or schedule a broadcast           | [incident desk](station-incidents.md) · [scheduled broadcasts](station-broadcasts.md)                                           |
| compare supported features and limitations                | [coverage matrix](station-coverage.md)                                                                                          |

![meshcord receiver timeline and packet evidence](assets/station-spectrum.png)

## development and design

[build and contribute](../../CONTRIBUTING.md) · [architecture](../../ARCHITECTURE.md) · [wire api](clients.md#wire-interface) · [package checks](windows-package.md) · [test evidence](verification.md)

the [effect and platform roadmap](effect-roadmap.md) covers windows reliability, the shared desktop and cli contract, and the boundaries a future port will use.

the [product requirements](prd.md), [desktop studies](desktop.md) and [architecture design](architecture.md) preserve design history, including future work. the [1.x documentation archive](https://github.com/Fuiste/meshcord/tree/095e5dfae136dc7344304ea06ed01290b0d5e0f3/docs) covers the older app.
