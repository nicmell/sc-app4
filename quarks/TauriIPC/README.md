# TauriIPC

TauriIPC connects sclang to a client such as sc-app, a Tauri IDE for SuperCollider. A bridge of the client sends JSON-RPC 2.0 requests to the language port of sclang, over UDP. TauriIPC answers them: it evaluates code, inspects objects, reads class files and serves the LanguageServer quark.

## Install

From the sc-app repository, run `npm run quark:install`. In sclang, `Quarks.install("<path of this folder>")` does the same. Both commands link this folder in the class library, so every change takes effect at the next start of sclang.

The classes are in `scide_tauri/`. sclang compiles that folder only with `-i tauri`. The SC IDE and other editors use other names, so they do not load these classes.

## Use

Start sclang with `-i tauri`, and with `TAURI_IPC_TOKEN` in its environment. In the sc-app repository, `npm run sclang` does this on the UDP port of the configuration of the app.

- TauriIPC answers the requests with the token, at the address of each request, with one line of JSON per datagram. It sends notifications to the address of the last request with the token.
- There is no connection, so TauriIPC posts nothing while the app is missing.
- If the port of `-u` is busy, sclang takes the next free port. If that port differs from `TAURI_IPC_PORT`, TauriIPC posts an error.
- `TauriIPC.stop` stops the answers. Without `TAURI_IPC_TOKEN`, TauriIPC stays idle.

## Requirements

SuperCollider 3.14 or later. The LanguageServer quark is optional: without it, the editor works without completion and help.
