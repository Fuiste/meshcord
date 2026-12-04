# install meshcord 2

## windows x64

download the [v2.0.0 setup executable](https://github.com/Fuiste/meshcord/releases/download/v2.0.0/meshcord-2.0.0-win-x64-setup.exe). run setup under the windows account that will own the station. the installer supplies the electron app, station service executable and cli runtime. open **meshcord 2** to get started or **meshcord station terminal** to use the cli. [release files](https://github.com/Fuiste/meshcord/releases/tag/v2.0.0)

to verify a download, save [SHA256SUMS](https://github.com/Fuiste/meshcord/releases/download/v2.0.0/SHA256SUMS) from the same release. in the downloads folder, run the following command and compare its hash to the line for the setup executable.

```powershell
Get-FileHash .\meshcord-2.0.0-win-x64-setup.exe -Algorithm SHA256
```

v2.0.0 is unsigned. to update, download the new installer from the project’s [releases](https://github.com/Fuiste/meshcord/releases), verify its checksum, close the desktop and stop running station profiles before setup.

a meshcore companion with a supported usb serial, windows bluetooth le or tcp connection enables live messaging. use the desktop’s **explore offline** option before attaching hardware. refer to the [desktop walkthrough](rebuild/station-desktop.md) for registration, pairing and send details.

## upgrade from a station preview

close the preview window. in **meshcord station terminal**, run `meshcord station stop --profile <name>` for each running profile to release its radios and close the bundled runtime. run the v2 installer and reopen the same profile. setup updates the preview in its existing installation directory. station data and the selected offline map pack live separately, under `%LOCALAPPDATA%\meshcord\stations\<name>` in a standard installation.

## migrate from meshcord 1.x or cascadia

v2 installs alongside the older app. close the old app and copy its full profile folder to a private backup location. start a fresh v2 profile and select **import existing profile**. choose the original folder containing `mesh-client.db`, review the capture, then confirm the import. reconnect the companion in v2 when you are ready. [migration, limits and rollback](rebuild/profile-migration.md)

## use the cli without installing the desktop

extract the [portable windows x64 cli](https://github.com/Fuiste/meshcord/releases/download/v2.0.0/meshcord-cli-2.0.0-win-x64.zip) into a folder you own. open powershell there and start a station.

```powershell
.\meshcord.cmd serve --profile field
```

leave that terminal open. from a second powershell in the same directory, check the station and list available serial ports.

```powershell
.\meshcord.cmd station status --profile field --json
.\meshcord.cmd radio ports --profile field --json
```

`field` is an example profile name. using a different name opens a separate history. stop the foreground station with ctrl+c. [cli walkthrough](rebuild/station-preview.md)

## common first-run problems

| symptom                                    | check                                                                                                                                                                       |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the desktop says **station did not start** | run `meshcord serve --profile <name>` in **meshcord station terminal** to see the startup error. once it says the station is ready, reopen that profile in the desktop.     |
| the port is missing or busy                | check that the usb cable carries data. disconnect the companion in its previous app, then refresh **find serial ports**. match its serial number when available.            |
| a paired radio is missing                  | scan in **radios**, confirm the device address, finish the windows pairing prompt and register that companion.                                                              |
| the chat list is empty after an upgrade    | check the profile name. a fresh profile starts empty. use the import preview for a 1.x database and reconnect its original radio to verify private channels.                |
| the map shows a coastline but no streets   | import a regional raster mbtiles pack in **map → add offline map pack**, then choose **view pack area**. [supported maps](rebuild/station-contacts.md#add-a-local-map-pack) |
