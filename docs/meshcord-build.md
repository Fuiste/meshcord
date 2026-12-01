# building meshcord

use node 24 and pnpm 12.17.0. the development shell runs with `pnpm dev`. the released application and development checkout use meshcord's own user-data directory. automated launch tests should always supply a disposable `--user-data-dir`.

## windows x64

the electron ble backend uses the native radio sidecar also shipped by mesh client cascadia v6.11.0. for a source build use `node scripts/build-reticulum-sidecar-release.mjs --platform win32 --arch x64` with the rust and platform prerequisites from the [development guide](development-environment.md). the staging directory is `resources/reticulum-sidecar/staged/win32-x64`.

to reuse an existing matching windows helper, verify it before staging. run from the meshcord checkout in powershell:

```powershell
$sidecar = Join-Path $env:LOCALAPPDATA 'Programs/mesh-client/resources/reticulum-sidecar/mesh-client-reticulum.exe'
if ((Get-FileHash -LiteralPath $sidecar).Hash -ne '706A47ACFC1292A785B87C52E651AF93DF6477A6ACE79A0612407E306BDB6AF6') {
  throw 'use the matching windows x64 helper or build it from source'
}
$stage = New-Item -ItemType Directory -Force 'resources/reticulum-sidecar/staged/win32-x64'
Copy-Item -LiteralPath $sidecar -Destination $stage.FullName
pnpm install --frozen-lockfile
pnpm build
pnpm exec electron-builder --win --x64 --dir --publish never
```

launch `release/win-unpacked/meshcord.exe`. keep the entire directory together. user data is separate from the application files.

## desktop tests

run `pnpm build` and then `pnpm test:e2e` from the meshcord checkout. playwright starts electron with a disposable local profile. radio workflows use a loopback companion. the suite covers onboarding, chat, channels, boards, media, network, maps, reconnects, settings, renderer storage migration and desktop navigation. macos dock badges run on macos. the local-model tests require explicit opt-in with `MESH_AI_REAL_MODEL=1` and their local provider prerequisites.

to exercise the inherited multi-protocol reference scenarios, set `MESH_CASCADIA_REFERENCE_ROOT` to a separately built mesh client cascadia checkout and run `pnpm test:e2e:cascadia`. its packaged-upgrade scenario additionally takes `MESH_PACKAGED_EXECUTABLE`. run `pnpm test:e2e --list` or `pnpm test:e2e:cascadia --list` to inspect the selected cases.

## other desktop targets

the same sources include macos and linux electron targets. build native helpers for the target system and architecture before running electron-builder there. use the [existing sidecar development notes](reticulum-development.md) for prerequisite toolchains. platform build support and testing on a physical companion are separate qualification steps.

## effect v4 development

start with the maintainer guidance shipped with the locked version in `node_modules/effect/AGENTS.md`. the service examples live in `ai-docs/src/01_effect/03_services`. resource acquisition and cleanup are under `05_resources`. the managed runtime example in `ai-docs/src/04_integration/10_managed-runtime.ts` shows how to call a service from a framework callback. [effect source and maintainer guide](https://github.com/Effect-TS/effect)

in meshcord, the profile ipc handler runs a service layer from an electron callback. the import program closes its sqlite snapshot before removing its temporary directory. the media session attaches its transfer fibers to the companion connection's scope. the chat shell stores typed, identity-scoped selection through effect atoms. follow the existing ownership boundary when extending each feature. [profile service](../src/main/ipc/meshcord-profile-handlers.ts) · [media session](../src/renderer/lib/meshcordMedia/session.ts) · [chat selection](../src/renderer/components/meshcord/conversationSelection.ts)
