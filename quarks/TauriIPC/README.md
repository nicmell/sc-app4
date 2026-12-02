# TauriIPC

TauriIPC connects sclang to sc-app, a Tauri IDE for SuperCollider. The app starts sclang and listens on a local TCP port. TauriIPC connects to that port and answers JSON-RPC 2.0 requests: it evaluates code, inspects objects and serves the LanguageServer quark.

## Install

From the sc-app repository, run `npm run quark:install`. In sclang, `Quarks.install("<path of this folder>")` does the same. Both commands link this folder in the class library, so every change takes effect at the next start of sclang.

The classes are in `scide_tauri/`. If the app starts sclang with `-i tauri`, sclang compiles that folder. The SC IDE and other editors use other names, so they do not load these classes.

## Use

The app sets `TAURI_IPC_PORT` and `TAURI_IPC_TOKEN` in the environment of sclang. At startup, TauriIPC connects to the port and sends the `ready` notification. Without these variables, TauriIPC stays idle.

## Requirements

SuperCollider 3.14 or later. The LanguageServer quark is optional: without it, the editor works without completion and help.
