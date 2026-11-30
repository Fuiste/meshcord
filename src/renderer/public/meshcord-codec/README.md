# codec2 for meshcord

the unmodified c2enc and c2dec js and wasm files are distributed under lgpl 2.1. copying contains the full license. worker.js is meshcord's application-side bridge.

the exact corresponding source is [codec2 at 67f31bce](https://github.com/drowe67/codec2/tree/67f31bce663caef85abb5dd2df62fb996b246c05), with the [emscripten patch and build script at 68e323e8](https://github.com/rameshvarun/codec2-emscripten/tree/68e323e8659a24efe600422861c3b50b3944e1eb). use emscripten 3.1.26 to rebuild. replace these four files to use a rebuilt or modified codec. the application never downloads codec code at runtime.

| file       | git blob sha1                            |
| ---------- | ---------------------------------------- |
| c2enc.js   | 9aedd924fcae40ef9c378959024076150ecdac5c |
| c2dec.js   | 3d1753c28c8efcb5f0a1cb63678317a95eeda8de |
| c2enc.wasm | ec93b0141d0c8821c46ddd33ac533c62f632941c |
| c2dec.wasm | 7eba45875dc079d753c08ee1da9e8d870f54c021 |
