# TauriIPC

TauriIPC connects sclang to a client such as sc-app, a Tauri IDE for SuperCollider. A client sends JSON-RPC 2.0 requests to the language port of sclang, over UDP, directly or through a bridge. TauriIPC answers them: it evaluates code, inspects objects and serves the LanguageServer quark.

## Install

From the sc-app repository, run `npm run quark:install`. In sclang, `Quarks.install("<path of this folder>")` does the same. Both commands link this folder in the class library, so every change takes effect at the next start of sclang.

The RPC classes are in `classes/`, which sclang compiles with any IDE, or with none. The documents of the editor and the language server are in `scide_tauri/`. sclang compiles that folder only with `-i tauri`, so they need it.

## Use

TauriIPC starts in every sclang that has it installed. In the sc-app repository, `npm run sclang` starts sclang with `-i tauri`, on the UDP port of the configuration of the app.

- TauriIPC answers every request at the address of that request, with one line of JSON per datagram. It sends notifications to the address of the last request.
- There is no connection, so TauriIPC posts nothing while no client sends requests.
- `npm run sclang` also sets `TAURI_IPC_PORT` to the port of `-u`. If that port is busy, sclang takes the next free port, and TauriIPC posts an error, because the bridge cannot reach sclang.
- Without `-i tauri`, the methods of documents and of the language server answer with an error, and `lsp.available` answers false.
- `TauriIPC.stop` stops the answers, and `TauriIPC.start` starts them again.

Warning: TauriIPC checks neither a token nor the sender of a request, and sclang listens on every network interface. If another machine can reach the language port of sclang, it can run any code with `eval`.

## Requirements

SuperCollider 3.14 or later. The LanguageServer quark is optional: without it, the editor works without completion and help.
