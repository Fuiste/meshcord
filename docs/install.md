# your first meshcord conversation

you need a windows x64 pc and one meshcore **companion radio**. the companion sends and receives messages over the air. the meshcord station runs on your pc and keeps the radio connection and chat history for both the desktop and the cli. nearby radios can exchange messages without internet access.

## prepare your radio

- **sold as a meshcore companion?** check the seller’s description for the connection type, such as companion usb or companion bluetooth. use the firmware already on the radio.
- **bare board or different firmware?** find the exact board model and revision in the meshcore flasher. follow its board-specific instructions and select the companion role for the connection you want. a repeater relays other people’s packets. your desktop connects to a companion. [official meshcore flasher](https://flasher.meshcore.io/) · [meshcore hardware and firmware guide](https://docs.meshcore.io/faq/)
- attach the antenna supplied for the radio’s band before transmitting. for usb, use a cable that carries data. ask your local mesh group which radio settings and public channel it uses. you’ll use those settings below.

## install and open the desktop

1. download the [windows x64 installer](https://github.com/Fuiste/meshcord/releases/download/v2.2.0/meshcord-2.2.0-win-x64-setup.exe) from the project release and run it under your windows account. it includes the desktop, station and cli.
2. open **meshcord 2** from the start menu. leave the local profile as `default` and choose **open station**. a profile is a named place on this pc for your radios, conversations and settings.
3. your first station opens **radio settings**. to explore before connecting hardware, choose **explore offline** on the welcome screen. you can return to **radios** from **all tools**.

the installer is unsigned. to verify your download, compare the result of `Get-FileHash .\meshcord-2.2.0-win-x64-setup.exe -Algorithm SHA256` in powershell with the installer line in the release’s [SHA256SUMS](https://github.com/Fuiste/meshcord/releases/download/v2.2.0/SHA256SUMS).

## connect it to windows

disconnect any phone, browser or other desktop app currently using the companion. in **radio settings**, choose the connection your firmware supports.

| connection   | steps                                                                                                                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| usb          | plug the radio into the pc. choose **usb → find serial ports**, select its port, then **add usb companion**. if several ports look similar, scan once with the radio unplugged and again after plugging it in. |
| bluetooth le | choose **bluetooth → scan for companions**. select the matching name and address. if pairing is needed, choose **pair companion**, complete the windows prompt, then **add bluetooth companion**.              |
| tcp          | for a companion with a reachable tcp endpoint, choose **tcp**, enter its configured host and port, then **add companion**.                                                                                     |

choose **connect** in the saved device’s row. look for **connected** beside the radio name. meshcord reads the companion’s channels and contacts. its public key identifies this radio even if its name changes.

## check tuning and say hello

1. under the connected radio, open **manage radio → companion**. set **advertised name** to the name you want neighbors to see. choose **radio tuning** and compare the frequency, bandwidth, spreading factor and coding rate with your local mesh’s published settings. if you need to change them, enter its values and select **apply radio setting**. [radio settings](rebuild/station-radio-settings.md) · [about meshcore presets](https://docs.meshcore.io/radio_presets/)
2. open **chat** and select **public** under your radio. if neighbors use a named hashtag channel, choose **+** beside **channels** to add that channel. write a short hello and select **send**.
3. open **send details** on your message. a repeat means your radio heard a relay send your packet onward. a direct acknowledgement comes from a destination radio. for a first two-way check, ask a nearby operator to reply on the same channel.

if chat stays quiet, check that the radio still says **connected**, verify the local tuning and channel with a neighbor, and try when someone is listening. a quiet channel can have no relays within earshot. open **network** to see which nodes your receiver has discovered.

## switching from another app

if your companion already works on the mesh, disconnect it from the old app and follow the connection steps above. its identity, configured channels and radio contacts travel with the device. message history stored by the other app is separate.

meshcord can import a local profile from mesh client cascadia or meshcord 1.x. close that app, make a private backup of the profile folder, then choose **import existing profile** in meshcord. select the folder containing `mesh-client.db`, review the preview and confirm the destination profile. with another client, start fresh using the channels on your companion. [supported data and backup steps](rebuild/profile-migration.md)

## use the cli on its own

extract the [portable windows x64 cli](https://github.com/Fuiste/meshcord/releases/download/v2.2.0/meshcord-cli-2.2.0-win-x64.zip) into a folder you own. open powershell in that folder and start the station.

```powershell
.\meshcord.cmd serve --profile default
```

leave that terminal open. in a second powershell in the same folder, run `.\meshcord.cmd radio ports --profile default --json` to list usb ports. a desktop installation includes **meshcord station terminal**, where the same commands start with `meshcord`. [cli walkthrough](rebuild/station-preview.md)

## updates and troubleshooting

- **install an update.** download the new installer and checksum from [releases](https://github.com/Fuiste/meshcord/releases). close the desktop and run `meshcord station stop --profile default` in **meshcord station terminal** for each running profile, substituting its name. run setup and reopen the same profile. in a standard installation, data and offline map packs live under `%LOCALAPPDATA%\meshcord\stations\<name>`.
- **port missing or busy.** check the cable, release the radio from its other app and scan again. a usb cable on a bluetooth-only companion may charge the radio while meshcord connects over bluetooth.
- **station did not start.** run `meshcord serve --profile default` in **meshcord station terminal** to see the error. once the station is ready, select **open station** in the desktop.
- **looking for a street map or messages heard across town?** add a regional map pack or connect an optional public analyzer. [offline maps](rebuild/station-contacts.md#add-a-local-map-pack) · [observation sources](rebuild/analyzer-observations.md#connect-a-source)
