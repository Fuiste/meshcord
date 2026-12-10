# build and verify the windows package

for normal installation, download the desktop installer or portable cli using the [install guide](../install.md). this page covers reproducing and checking the windows x64 package.

## build on windows x64

install node 24, the pnpm version pinned in `package.json`, and a windows 10 or 11 sdk. the sdk compiles the included bluetooth adapter. the first package build downloads the pinned node runtime and verifies its sha256.

```powershell
pnpm install --frozen-lockfile
node scripts/build-station-desktop.mjs --dir
pnpm exec playwright test --config=playwright.station.config.ts
node scripts/check-station-package.mjs
node scripts/package-station-cli.mjs
node scripts/build-station-desktop.mjs --win --from-unpacked
node scripts/check-station-installer.mjs "release/station/meshcord-2.2.0-win-x64-setup.exe"
```

find the installer, unpacked desktop and portable cli under `release/station`. the package checks open a disposable profile, load native bindings and confirm that the bundled cli can query the station after the window closes. the installer check repeats the package test against an extracted installation. the [windows workflow](../../.github/workflows/station-windows.yaml) also tests a per-user installation and generates `SHA256SUMS`.

## check the installed clients

run `node scripts/check-station-v21.mjs` after building the unpacked package to rehearse an upgrade with a disposable profile and a simulated companion. the check verifies the published v2.1.0 portable cli checksum, runs old and current clients against both stations, and checks message ids, unread position and event replay after reopening the profile. the windows workflow also runs the published v2.1.0 installer and upgrades its per-user registration on a clean hosted runner.

open **meshcord 2**, enter a disposable profile name such as `field`, and choose **open station**. from **meshcord station terminal**, query the same station.

```powershell
meshcord station status --profile field --json
meshcord chat list --profile field --json
```

closing the desktop leaves the station running. to release its radios and stop the process, run the following command.

```powershell
meshcord station stop --profile field
```

the installed cli is at `<install directory>\resources\station\meshcord.cmd`. the portable zip includes the same runtime and native adapters. extract it to a folder you own, then follow the [cli quick start](station-preview.md). record the commit, artifact hashes, signing status and [release checks](verification.md) when publishing a build.
