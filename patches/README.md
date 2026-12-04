# dependency patches

pnpm applies these patches during installation. the exact versions and hashes are recorded in the workspace settings and lockfile.

| package | reason |
| --- | --- |
| debug 4.4.3 | inlines the duration formatter so native serial support bundles consistently. |
| eslint-plugin-jsx-a11y 6.10.2 | accepts the named minimatch export used by the pinned lint toolchain. |
| node-gyp 12.4.0 | passes the header archive stream through the current tar extraction api. |

when upgrading a patched dependency, check whether upstream includes the fix before carrying the patch forward. run the frozen install, tests, and packaged checks after updating the lockfile.
