# build and verify the windows preview

the preview installs the electron desktop, the local station and its cli together. it has its own windows application id and profile directory, so you can test it alongside the installed meshcord client.

## build from this checkout

use windows x64, node 24, the pnpm version in `package.json`, and a windows 10 or 11 sdk. the sdk compiles the included bluetooth adapter. the first package build downloads the pinned node runtime and verifies its sha256 against the release manifest.

```powershell
pnpm install --frozen-lockfile
node scripts/build-station-desktop.mjs --dir
node scripts/check-station-package.mjs
node scripts/build-station-desktop.mjs --win --from-unpacked
node scripts/check-station-installer.mjs "release/station-preview/meshcord station preview Setup 2.0.0-alpha.1.exe"
```

find the installer and unpacked application in `release/station-preview`. the first check opens the packaged desktop with a disposable profile, loads its serial and database bindings from their packaged paths, queries the station with its bundled cli after the window closes, then stops the station. the second extracts the installer to a temporary directory, repeats that check outside the source checkout and prints its sha256. neither check requires a radio.

## start either client

open **meshcord station preview** from start, choose a profile name and select **open station**. opening the desktop again attaches to the same profile. the **meshcord station terminal** shortcut opens a shell with the bundled `meshcord` command on its path.

```powershell
meshcord station status --profile field --json
meshcord station stop --profile field
meshcord serve --profile field
```

`serve` starts a foreground station for a terminal-only session. run other commands from a second terminal. the cli also runs by its full path at `<install directory>\resources\station\meshcord.cmd`.

## release evidence

keep the commit, installer sha256, test results and signing status together. builds without a configured signing certificate are unsigned previews. use the [release verification guide](verification.md) to assess broader distribution and the [desktop operator guide](station-desktop.md) to rehearse onboarding and migration.
