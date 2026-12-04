# working on meshcord

meshcord has two clients, the electron desktop and the cli. both use the same local station. keep radio access, sqlite writes and command handling in the station. the electron renderer uses its typed preload bridge. [architecture](ARCHITECTURE.md)

- keep effect v4 services scoped to their owners. use typed errors and release resources on cancellation and shutdown. check the guidance shipped with the pinned dependency when changing an effect API.
- preserve existing station profiles and the read-only importer for meshcord v1 and mesh client cascadia. use disposable profiles and simulated companions for tests. keep real radio keys, channels, locations, maps and user data out of fixtures and screenshots.
- represent missing measurements explicitly. distinguish radio acceptance, overheard repeats and confirmed delivery in the UI and CLI.
- keep the renderer sandboxed. load credentials in the station and use the existing local transport and IPC validation for new commands.
- make small conventional commits. run `pnpm run check:pr` before pushing. changes to packaging, the native bridge or radio workflows also need the Windows desktop and installer checks.

see [contributing](CONTRIBUTING.md) for the build and [security](SECURITY.md) for private reporting.
