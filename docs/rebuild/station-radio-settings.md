# configure a companion

open **radio settings** and find the connected radio by name, endpoint, or public key. choose **manage radio**, then **companion** to edit a local setting, **channels** to manage slots, or **firmware** for supported firmware controls and image inspection. meshcord reads settings back from that companion before displaying success. an advert reports acceptance by the local radio. a receiving station supplies independent evidence of reception.

to connect a new radio, choose **usb**, **bluetooth**, or **tcp** under **add a companion**. usb is selected first. a serial port or bluetooth device appears after a scan. disconnect a companion from its previous workspace before connecting it here.

| control                      | what it changes                                                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| advertised name and location | the companion’s name and stored coordinates                                                                                              |
| radio tuning                 | frequency, bandwidth, spreading factor and coding rate. a confirmed retune starts a new spectrum segment                                 |
| transmit power               | signed dbm, up to the radio’s reported maximum                                                                                           |
| path hash width              | one to three bytes when the firmware reports support                                                                                     |
| sync clock and advertise     | set and verify the companion clock, or send a zero-hop or flood advert                                                                   |
| telemetry sharing            | independently deny, allow permitted contacts or allow all contacts for base, location and environment data                               |
| location in adverts          | enable or disable sharing stored coordinates in radio advertisements                                                                     |
| automatic contacts           | choose all types or selected types, toggle each type, set the hop limit and choose whether to replace the oldest non-favourite when full |
| default flood scope          | configure a persistent region hashtag or clear it. readback verifies the scope key fingerprint                                           |

**firmware settings** reads the selected control on demand. protocol v14 companions can expose timezone, bluetooth pin, airtime factor, duty cycle, interference threshold, cad, rx gain, rx/tx delay, agc reset, wi-fi, notification sound and firmware retry settings. each build decides which controls exist. the form shows the reported value, editability and any restart requirement.

## saved wi-fi

the companion firmware stores one network name and password. choose `wifi.ssid` under **firmware settings** to edit the name or clear both saved values. **clear saved wi-fi** requires a second click. the firmware receipt asks you to reboot to apply the change. a build with a compiled-in default may show that network afterward. [companion firmware](https://github.com/meshcore-dev/MeshCore/blob/companion-v1.19.0/examples/companion_radio/MyMesh.cpp)

select `wifi.pwd` to set the password. on supporting builds, **reveal saved wi-fi password** displays the current value until you hide it, switch away, or wait 15 seconds. ordinary reads stay masked. the cli can export to a new file under an owner-only directory. it prints a receipt and leaves an existing file intact. if the export fails after creation, its new file stays empty. the local station keeps the reveal out of history, events and backups.

```sh
meshcord settings device-get wifi.ssid --radio <radio> --json
meshcord settings export-wifi <private-directory>/<new-file> --radio <radio>
meshcord settings clear-wifi --radio <radio> --expect <wifi.ssid-revision>
```

## join or change a channel

choose an explicit slot under **channel slots**. slot zero is reserved for the public channel. a hashtag derives its key from the complete name including the leading `#`. a private channel requires the same 32 hexadecimal digits on each participant. the fingerprint identifies the installed key.

renaming a slot preserves its key and history. replacing the key opens a separate conversation and archives the old one. removing a slot keeps its history in the station profile. if another client changed the radio, refresh and review the current slot before trying again.

meshcore delivers queued messages with a slot number. meshcord drains the old queue before replacing a key. it keeps text received across the change in an unassigned inbox, including recovery after disconnection. inspect it with `meshcord channel unresolved --radio <radio> --json`. data frames in that interval retain timing and slot evidence only.

## use the cli

replace the placeholders with your station’s full radio public key and current revisions. use the same `--profile` for all commands. the global station revision identifies the self settings and each occupied slot has a separate revision.

```sh
meshcord settings show --radio <radio> --json
meshcord settings power 14 --radio <radio> --expect <settings-revision>
meshcord settings privacy location selected --radio <radio> --expect <settings-revision>
meshcord settings contact-filter repeaters on --radio <radio> --expect <settings-revision>
meshcord settings default-scope '#valley' --radio <radio> --expect <settings-revision>
meshcord settings device-list
meshcord settings device-get notify.sound --radio <radio>
meshcord settings device-set notify.sound off --radio <radio> --expect <device-setting-revision>
meshcord settings device-set wifi.pwd --value-file wifi-password.txt --radio <radio> --expect <device-setting-revision>
meshcord channel list --radio <radio> --json
meshcord channel hashtag 6 '#trail' --radio <radio> --expect empty
meshcord channel rename 6 'trail crew' --radio <radio> --expect <slot-revision>
meshcord channel private 6 'crew' --key-file crew.key --radio <radio> --expect <slot-revision>
meshcord channel remove 6 --radio <radio> --expect <slot-revision>
```

the cli reads the private key from the named file. the station stores the command digest and key fingerprint. use the same `--command-id` to recover the result after a client timeout. when a physical write has an unknown outcome, reconnect and inspect the slot before issuing another command.

pin and wi-fi password writes report firmware acceptance. their values stay out of command arguments, receipts and history. reuse the command id to retrieve the original receipt, and use a new id for a different credential.

## qualification and remaining controls

the synthetic tcp companion verifies radio identity, retained repeat mode during retuning, maximum power, stale revisions and stable conversation identity across rename, replacement and removal. physical radio qualification is pending.

the [channel composer](station-desktop.md#move-around-chat) supports a per-message region. [repeater region lookup](station-repeaters.md) reads public scopes from a selected peer with a direct route. manage [per-contact grants](station-contacts.md) in the network directory. the saved wi-fi controls above use the selected companion firmware. see the [firmware setting registry](../../src/shared/meshcoreDeviceDescriptors.ts), [legacy radio settings screen](https://github.com/Fuiste/meshcord/blob/095e5dfae136dc7344304ea06ed01290b0d5e0f3/src/renderer/meshcord/MeshcordRadioSettings.tsx), [meshcore companion protocol](https://github.com/meshcore-dev/MeshCore/wiki/Companion-Radio-Protocol) and [firmware command handlers](https://github.com/meshcore-dev/MeshCore/blob/main/examples/companion_radio/MyMesh.cpp).
