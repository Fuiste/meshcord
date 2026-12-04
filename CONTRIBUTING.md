# contributing to meshcord

## first build

use windows x64 for the packaged desktop and bluetooth helper. install node 24 (the release runtime is 24.23.0), pnpm 12.17.0 and the windows 10 or 11 sdk. clone the project and open a terminal at its root. if you already have a station running, give your development copy a disposable station home to keep real radios and message history separate.

```powershell
git clone https://github.com/Fuiste/meshcord.git
cd meshcord
pnpm install --frozen-lockfile
$env:MESHCORD_STATION_HOME = Join-Path $env:TEMP "meshcord-dev-stations"
pnpm dev
```

select **explore offline** to navigate without hardware. run `pnpm build` for the standalone desktop and cli or `pnpm build:station` for the headless station and cli.

## make a change

start with the [architecture overview](ARCHITECTURE.md) and [maintainer guide](docs/rebuild/maintaining.md). a device connection lives in a station service. expose its operations through the shared contract so the graphical and terminal clients see the same result. use the pinned effect v4 dependency’s guidance for service lifetimes, typed failures and interruption.

use small conventional commits. include a regression test when changing observable behavior. desktop fixtures start disposable stations and simulated companions. inspect your own changes before staging them and run the relevant checks.

```sh
pnpm test:run
pnpm test:e2e
pnpm check:pr
```

for release changes, follow the [windows packaging guide](docs/rebuild/windows-package.md). include the operating system, firmware or fixture, steps to reproduce and commands run in the pull request. redact private keys, passwords, exact coordinates and message history from issue reports and screenshots.

[code of conduct](CODE_OF_CONDUCT.md) · [security reporting](SECURITY.md) · [license](LICENSE)
