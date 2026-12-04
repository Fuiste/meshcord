# building meshcord

to install the packaged app, follow [getting started](../README.md#getting-started). to run meshcord from a checkout, use node 24 and pnpm 12.17.0, the version pinned in [package.json](../package.json).

## run from source

from the repository root, install the locked dependencies and start electron.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

choose **open offline** to explore the workspace. a development launch can reuse your desktop profile. for a test run with an isolated profile and a simulated companion, use the [desktop tests](#desktop-tests).

## windows x64

the windows package needs a native helper for bluetooth. install the rust and windows tools in the [development guide](development-environment.md), then build and stage the helper from the repository root.

```powershell
node scripts/build-reticulum-sidecar-release.mjs --platform win32 --arch x64
```

if you already have mesh client cascadia v6.11.0 installed, you can stage its verified x64 helper instead. this powershell example checks the file at the default install location.

```powershell
$sidecar = Join-Path $env:LOCALAPPDATA 'Programs/mesh-client/resources/reticulum-sidecar/mesh-client-reticulum.exe'
if ((Get-FileHash -LiteralPath $sidecar).Hash -ne '706A47ACFC1292A785B87C52E651AF93DF6477A6ACE79A0612407E306BDB6AF6') {
  throw 'use the matching windows x64 helper or build it from source'
}
$stage = New-Item -ItemType Directory -Force 'resources/reticulum-sidecar/staged/win32-x64'
Copy-Item -LiteralPath $sidecar -Destination $stage.FullName
```

once the dependencies are installed and the helper is staged, build the unpacked app.

```powershell
pnpm build
pnpm exec electron-builder --win --x64 --dir --publish never
```

launch `release/win-unpacked/meshcord.exe`. keep the rest of that directory alongside the executable.

## desktop tests

run the desktop suite after building the app.

```sh
pnpm build
pnpm test:e2e
```

playwright launches electron with a disposable local profile. radio scenarios use a loopback companion. the suite covers onboarding, chat, boards, media, network, maps, reconnects, settings and profile migration. see [feature coverage](meshcord-parity.md) for individual scenarios. macos dock badges run on macos. local-model tests need their provider and `MESH_AI_REAL_MODEL=1`.

to exercise the inherited multi-protocol reference scenarios, set `MESH_CASCADIA_REFERENCE_ROOT` to a separately built mesh client cascadia checkout and run `pnpm test:e2e:cascadia`. its packaged-upgrade scenario additionally takes `MESH_PACKAGED_EXECUTABLE`. run `pnpm test:e2e --list` or `pnpm test:e2e:cascadia --list` to inspect the selected cases.

## other desktop targets

the sources also include macos and linux electron targets. build the native helper for your target system and architecture before running electron-builder there. see the [sidecar development notes](reticulum-development.md) for the required toolchains.

## effect v4 development

start with the maintainer guidance shipped with the locked version in `node_modules/effect/AGENTS.md`. the service examples live in `ai-docs/src/01_effect/03_services`. resource acquisition and cleanup are under `05_resources`. the managed runtime example in `ai-docs/src/04_integration/10_managed-runtime.ts` shows how to call a service from a framework callback. [effect source and maintainer guide](https://github.com/Effect-TS/effect)

in meshcord, the profile ipc handler runs a service layer from an electron callback. the import program closes its sqlite snapshot before removing its temporary directory. the media session attaches its transfer fibers to the companion connection's scope. the chat shell stores typed, identity-scoped selection through effect atoms. follow the existing ownership boundary when extending each feature. [profile service](../src/main/ipc/meshcord-profile-handlers.ts) · [media session](../src/renderer/lib/meshcordMedia/session.ts) · [chat selection](../src/renderer/components/meshcord/conversationSelection.ts)
