# build and verify the windows preview

the 2.0.0-alpha.5 station preview installs the electron desktop, local station and cli together. it has its own windows application id and profile directory. installing it over an earlier station preview keeps your station profile. the stable meshcord client can stay installed alongside it.

## build from this checkout

the [windows packaging workflow](../../.github/workflows/station-windows.yaml) runs these checks on a clean runner. open a successful run for your commit and download its `meshcord-windows-x64-<commit>` artifact. inside are the installer, portable cli and `SHA256SUMS`. compare a downloaded file with its listed digest using `Get-FileHash -Algorithm SHA256`.

use windows x64, node 24, the pnpm version in `package.json`, and a windows 10 or 11 sdk. the sdk compiles the included bluetooth adapter. the first package build downloads the pinned node runtime and verifies its sha256 against the release manifest.

```powershell
pnpm install --frozen-lockfile
node scripts/build-station-desktop.mjs --dir
pnpm exec playwright test --config=playwright.station.config.ts
node scripts/check-station-package.mjs
node scripts/package-station-cli.mjs
node scripts/build-station-desktop.mjs --win --from-unpacked
node scripts/check-station-installer.mjs "release/station-preview/meshcord station preview Setup 2.0.0-alpha.5.exe"
```

find the installer and unpacked application in `release/station-preview`. the first check opens the packaged desktop with a disposable profile, loads its serial and database bindings from their packaged paths, queries the station with its bundled cli after the window closes, then stops the station. the installer check extracts the installer to a temporary directory, repeats that check outside the source checkout and prints its sha256. neither check requires a radio.

## start either client

open **meshcord station preview** from start, enter `field` as the profile name and select **open station**. the **meshcord station terminal** shortcut opens a shell with the bundled `meshcord` command on its path. inspect the same station there.

```powershell
meshcord station status --profile field --json
meshcord chat list --profile field --json
```

for a terminal-only session, start `meshcord serve --profile field` in one terminal and run commands in a second. closing the desktop leaves the station running. use `meshcord station stop --profile field` when you want to stop the receiver and release its radios. the cli also runs by its full path at `<install directory>\resources\station\meshcord.cmd`. [two-client walkthrough](clients.md)

## run the portable cli

for a machine with no desktop installation, extract `meshcord-cli-2.0.0-alpha.5-win-x64.zip` to a folder you own. open powershell there, run `.\meshcord.cmd serve --profile field`, then use `.\meshcord.cmd station status --profile field --json` in a second terminal. the archive includes node, the station, native radio adapters and licenses. the packaging check compares every extracted file with the installer's station payload and runs the windows command launcher from a path containing spaces.

## release evidence

keep the commit, installer sha256, test results and signing status together. builds without a configured signing certificate are unsigned previews. use the [release verification guide](verification.md) to assess broader distribution and the [desktop operator guide](station-desktop.md) to rehearse onboarding and migration.
