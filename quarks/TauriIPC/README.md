# TauriIPC

TauriIPC connects sclang to a client such as sc-app, a Tauri IDE for SuperCollider. A bridge of the client listens on a local TCP port. TauriIPC connects to that port and answers JSON-RPC 2.0 requests: it evaluates code, inspects objects, reads class files and serves the LanguageServer quark.

## Install

From the sc-app repository, run `npm run quark:install`. In sclang, `Quarks.install("<path of this folder>")` does the same. Both commands link this folder in the class library, so every change takes effect at the next start of sclang.

The classes are in `scide_tauri/`. sclang compiles that folder only with `-i tauri`. The SC IDE and other editors use other names, so they do not load these classes.

## Use

Start sclang with `-i tauri`, and with `TAURI_IPC_PORT` and `TAURI_IPC_TOKEN` in its environment. `TAURI_IPC_HOST` sets the host, and the default is `127.0.0.1`. In the sc-app repository, `npm run sclang` does this.

At startup, TauriIPC tries to connect every second until the bridge listens, then sends the `ready` notification. If the bridge closes the connection, sclang posts one `Broken pipe` error, and TauriIPC connects again. While the bridge is down, sclang posts one `Connection refused` line for each attempt. While the connection is idle, TauriIPC sends an empty line every second, because a failed write is the only way sclang notices the close. `TauriIPC.stop` ends the connection and the attempts. Without `TAURI_IPC_PORT`, TauriIPC stays idle.

## Requirements

SuperCollider 3.14 or later. The LanguageServer quark is optional: without it, the editor works without completion and help.
