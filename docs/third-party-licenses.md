# third-party notices

meshcord is distributed under gpl-3.0-or-later. the dependency versions for a source release are recorded in its package manifest and lockfile. the package build generates notices from the actual bundled dependencies.

| distribution component   | where to find the notices                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| station and portable cli | `THIRD-PARTY-NOTICES.txt` beside `meshcord.cjs`; native packages carry additional notices in their own directories                                              |
| node runtime             | `NODE-LICENSE.txt` beside `node.exe`                                                                                                                            |
| desktop                  | electron’s license and chromium notices in the installation directory, plus generated main-process and renderer notices in the app archive                      |
| media codecs             | codec2 encoder and decoder files, their lgpl-2.1 license and exact corresponding-source instructions ship together in the renderer’s `meshcord-codec` directory |
| offline world map        | public-domain natural earth land, lakes and populated places. locally imported raster maps retain their supplied attribution                                    |

the desktop installer keeps the station payload under `resources/station`. the standalone cli archive places it in the extracted directory. regional map tiles selected by an operator may have their own terms.

[meshcord license](https://github.com/Fuiste/meshcord/blob/v2.1.0/LICENSE) · [codec2 build and source](https://github.com/Fuiste/meshcord/tree/v2.1.0/src/renderer/public/meshcord-codec) · [natural earth data](https://www.naturalearthdata.com/about/terms-of-use/)
