# Plan: the language server on the Node bridge, with the sclang of another IDE

## Context

The Monaco editor will become a component of a plugin, in a later plan. While a plugin is in development, its page runs on the Node bridge. The only sclang can be the one of another IDE, with the LanguageServer quark serving that IDE.

Part A, in `plans/lsp-tcp-part-a.md`, gave the channel `/lsp` to the Rust bridge only:

- Our `LSP` class compiles only under `sclang -i rpc`.
- It needs `SCLANG_LSP_PORT`, which only the app sets.

After this plan, an editor on the Node bridge gets completion, hover and signature help from the LanguageServer quark of the sclang of another IDE. No second language server starts, and the other IDE sees no change. The app works as before.

The user decided on 2026-12-06:

- One sclang only.
- The capabilities can be the defaults of the LanguageServer quark.
- No reviewer agent at the end of the implementation.

Out of scope:

- The editor as a component of a plugin. That plan also gives the page alone of a plugin its `lspPort`, through a define of `pluginSclangRpc`.
- Fixes in the LanguageServer quark itself.

## Facts

A spike of 2026-12-06 measured these facts. It ran sclang in the IDE of the LanguageServer quark, with `SCLANG_LSP_ENABLE=1` and the two UDP ports of the quark. A fake client of the quark spoke to it on UDP. It added a second `LSPConnection` that registers no providers, on a TCP connection, as `LSP.sc` builds it. The LanguageServer quark was on its branch develop, at commit `562ebf2`.

### The start of sclang

- While `SCLANG_LSP_ENABLE` is set, the quark overrides `Main:startup`, and delays `StartUp.run` until the client sends `initialize`.
- Before that `initialize`, the RPC does not answer, because it starts in a function of `StartUp`. After it, the RPC answers, and the providers are in their table.

### The providers

- `LSPConnection.providers` is a class variable: one table for every connection. After the `initialize` of the other client, it held 34 entries, each bound to the connection of that client.
- `prHandleMessage` takes the provider from that table, and replies through the connection that received the message.
- Through the second connection, the providers of the other client answered:
  - completion after `SinOsc.`: 345 items, in 16 to 33 ms.
  - hover on `SinOsc`: `**SinOsc : PureUGen**`, in 2 ms.
  - signature help after `SinOsc.ar(`: `Meta_SinOsc:ar(freq = 440.0, phase = 0.0, mul = 1.0, add = 0.0)`, in 75 to 93 ms.
- The other client got nothing during those requests. Its own hover still answered, on its port only.
- The capabilities that the providers of the table give equal those of the `initialize` response of the other client.
- A completion request needs `context`: the quark reads `params["context"]["triggerCharacter"]`. Monaco always sends it.

### An initialize from a second client

An `initialize` through the second connection did four things:

- It ran `StartUp.run` again.
- It restarted our RPC: `OSCdef(\rpc)` became a new object, so `Objects.reset` ran.
- It rebuilt the providers with the capabilities of that client.
- It sent `serverStatus` and `workspace/configuration` to the other client.

### The documents of the quark

- In the IDE of the quark, the quark's own `LSPDocument` holds the text of each document. It applies a ranged edit at a byte offset, because `lineCharToIndex` counts the bytes of the string.
- On the line `"è".postln; Sin`, an insert of `Osc.` at UTF-16 character 15 gave `"è".postln; SiOsc.n`. Its sync mode is incremental, so each edit sends a range.
- `document.setCurrent` fails in the IDE of the quark, because the quark's `Document` has no `findByQUuid`. Its `implementationClass`, `LSPDocument`, has it.

### sclang

- sclang compiles a class that names a missing class. At the call, it logs `Class '…' not found`, and the name evaluates to nil.
- `eval` cuts a String result at 200 characters.

## Design

### The quark

- `quarks/RPC/scide_rpc/LSP.sc` moves to `quarks/RPC/classes/LSP.sc`, so that every IDE compiles it. Its direct references to the classes of the LanguageServer quark run only after the checks of `start`.
- When `LSPConnection` and `LSPDocument` exist, `LSP.available` is true. `LSPDocument` is ours under `-i rpc`, and the quark's in the IDE of the quark. It checks no port.
- `LSP.start { |clientCapabilities, port| }`:
  - Without the LanguageServer quark, it fails as before. Without `LSPDocument`, it fails with a message that names the IDE it needs.
  - When sclang has `SCLANG_LSP_PORT`, it dials that port, else `port`. The process that starts sclang next to its bridge sets the variable, so the variable wins. Without both, it fails with `no port for the language server: the page gives none, and sclang has no SCLANG_LSP_PORT`.
  - When `LSPConnection.providers` holds providers other than `initialize`, it registers nothing. It computes the capabilities from those providers, as `addProviders` does. Else it calls `addProviders`, as before.
  - It keeps the filter of the capabilities.
  - When our `LSPDocumentView` is missing, the quark's own `LSPDocument` holds the text. Then `start` returns a copy of `textDocumentSync` with `change: 1`, so the editor sends the whole text at each change.
- `apis/lsp.rpc.scd` calls `LSP` directly, and passes the optional `port`.
- When `Document` does not respond to `findByQUuid`, `Objects.document` asks `Document.implementationClass`. Without `Document`, its message names the IDE it needs.
- The protocol stays 7, because `port` is optional.

### The Node bridge

- A new module, `packages/sclang-rpc-bridge/src/lsp.ts`, holds the channel. It follows `src-tauri/src/lsp.rs` and the rules of `docs/bridge.md`:
  - The first connection of sclang wins, and every other one closes at once.
  - The bridge keeps one client of `/lsp`. A new client closes the old one with 4002.
  - The end of the connection of sclang closes the client with 1011.
  - The messages of the client wait in a queue until sclang connects. When its client goes, or another client replaces it, the queue goes. A replaced client sends nothing more.
  - To sclang, each message travels as `/lsp ,b` after a length of 4 bytes. From sclang, the bridge cuts the stream at each `Content-Length`, with limits of 1,024 bytes for a header and 64 MiB for a body.
  - A listener of `error` on the TCP server keeps an error of accept from ending the process.
- `bridge.ts` gets the option `lsp: { port }`:
  - The listener of the channel binds before the WebSocket.
  - On a busy port, the channel stays off: `Bridge.lspPort` is undefined, and `Bridge.lspError` holds the error.
  - The handler of upgrades sends `/lsp` to the channel before the RPC. Without the channel, `/lsp` answers 404.
  - New events, with the texts of the Rust bridge: `lsp-connected`, `lsp-closed`, `lsp-invalid`, `lsp-refused` and `lsp-accept-failed`.
- `settings.ts` gets `lsp: { enabled, port }`, true and 57132 by default, with the checks and the messages of `config.rs`. `config.ts` and the type of `PluginConfig.bridge` accept it.
- `cli.ts`, `dev.ts` and `build.ts` pass `lsp` to the bridge, and print its events and a busy port.
- When the channel is on, `runSclang` sets `SCLANG_LSP_PORT` to its port. Otherwise it removes the variable.

### The client and the page

- In `sclang-rpc`, `Bridge` gets `lspPort` in its variant with `url`. `LspSession` takes `port` in its options, and passes it to `lsp.start`. In `protocol.ts`, `lsp.start` takes `port`.
- If `window.__SCLANG_RPC__` has `lspPort` and `lsp.available` is true, `src/lsp.ts` starts a language client, and passes the port. If its bridge has the channel, a host gives `lspPort`, and otherwise not. So no page opens `/lsp` on a bridge without it.
- In `src-tauri/src/lib.rs`, `start` also returns the port of the listener. The script that the app gives the page adds `lspPort`, and leaves the key out without the channel.
- With `--real`, the driver of run-sc-app sets `lspPort` from `SC_APP_LSP_PORT`, 57132 by default.
- The SDK version stays 5, because `lspPort` and the option `port` only add to the API.

## Workflow

- The branch of PR #31, from `main`. Implement every step on Opus 5.5 at max effort, with no subagent.
- Each step ends with its checks and one commit. Then report in a few lines and go on. If a check fails in a way that this plan does not foresee, stop and ask.
- Before each compile or build, read `ps` and `memory_pressure -Q`. Time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, read which processes listen on 1420, 1430, 3001, 57131, 57132 and UDP 57120. If a process that this session did not start holds one, stop and ask.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`. "The smoke test passes" means every other check.
- No reviewer agent at the end. Open the PR, and merge it with `gh pr merge --merge`.
- At the end, remove the JS and TS build outputs, unless an app of the user runs.

## Steps

### Step 0: the plan

This file. `plans/lsp-tcp-part-a.md` points to it where it says that the Node bridge does not change.

### Step 1: the quark in another IDE

- `quarks/RPC/classes/LSP.sc` takes the place of `scide_rpc/LSP.sc`, with the changes of the design. `apis/lsp.rpc.scd` and `classes/Objects.sc` change too.
- `packages/sclang-rpc/src/protocol.ts`: `lsp.start` takes `port`.
- `packages/sclang-rpc/test/sclang/harness.ts`: an option starts sclang in the IDE of the quark, with `SCLANG_LSP_ENABLE` and the two UDP ports of the quark. A fake client of the quark, now `QuarkClient`, plays the other client:
  - It waits for `***LSP READY***`. Then it sends `initialize`, with a capability for each provider, and `initialized`.
  - It answers the requests of the server with nulls, and keeps what it gets. `request` sends a request of that client, and waits for its answer.
  - Then `Session.start` waits for `hello`, as before.
- A new file of tests, which `plans/lsp-generic.md` later removed:
  - `lsp.start` with `port` returns the capabilities of the `initialize` of the other client, without the filtered ones, and with `textDocumentSync.change` 1. The hover provider of the table stays the same object.
  - Completion, hover and signature help answer on our channel. The fake client gets nothing meanwhile. Its own hover answers on its port, and not on our channel.
  - A change of the whole text after `"è"` keeps the text, which `eval` reads back.
  - `document.setCurrent` works, and sets `Document.current`.
  - In the IDE of the quark without `SCLANG_LSP_ENABLE`, `lsp.start` registers the providers, and hover works.
- `lsp.test.ts`: `lsp.available` is true without `SCLANG_LSP_PORT`. `lsp.start` without a port fails with the new message, and dials the port that it gets. Under `-i rpc`, `textDocumentSync.change` stays 2.
- `ide.test.ts`: the new messages under `-i none`.
- Check: `npm run test:sclang`.

### Step 2: the channel in the Node bridge

- Files: the new `packages/sclang-rpc-bridge/src/lsp.ts`, then `bridge.ts`, `settings.ts`, `config.ts`, `plugin.ts`, `cli.ts`, `dev.ts`, `build.ts` and `sclang.ts`.
- A new file of tests, `test/lsp.test.ts`, with the cases of the tests of `lsp.rs`:
  - the framing, the decoder and its limits.
  - both directions, and a message of 100 KB.
  - the queue before sclang connects.
  - a second client, which closes the first one with 4002.
  - a second connection, closed while sclang keeps the channel.
  - the end of the connection of sclang, which closes the client with 1011.
  - a replaced client, which sends nothing to sclang.
  - without the channel, 404 at `/lsp` while the RPC works. A busy port.
- `settings.test.ts` and `config.test.ts`: the checks of `lsp`.
- `cli.test.ts`: the command `sclang` sets `SCLANG_LSP_PORT` to the configured port over an inherited one, and removes it with `lsp.enabled` false.
- Check: `npm test` and `npm run build`.

### Step 3: the client and the page

- Files: `packages/sclang-rpc/src/connection.ts` and `lsp.ts`, with a unit test of the port, then `src/lsp.ts`, `src-tauri/src/lib.rs` and the driver of run-sc-app.
- Check: `npm test`, `npm run build`, `cargo test` and the smoke test.

### Step 4: docs and the skill

- `docs/bridge.md`: the channel in both bridges, and the configuration of the Node bridge.
- `docs/rpc.md`: `lsp.available`, `lsp.start` with `port`, the reuse of the providers, the full sync, and `document.setCurrent` in the IDE of the quark.
- `docs/plugins.md` and the README of `sclang-rpc-bridge`: `bridge.lsp`, and the command `sclang`, which sets `SCLANG_LSP_PORT`.
- `docs/app.md`: `lspPort`. The README of `sclang-rpc`: `lspPort` and the option `port`. `CLAUDE.md`: the channel in both bridges, and `LSP` in `classes/`.
- The skill run-sc-app:
  - The flow "Editor against the real sclang" checks completion and hover over the Node bridge.
  - A new flow uses a script in the folder of the skill. The script starts sclang in the IDE of the quark, and plays the other client until SIGTERM. `plans/lsp-generic.md` later removed it.
  - The new numbers of tests.
- Lint the edited docs.

## Checks of this plan

- `npm test`, `cargo test`, `npm run test:sclang`, `npm run build` and the smoke test.
- The Node bridge with our sclang: `npx sclang-rpc-bridge bridge` and `npx sclang-rpc-bridge sclang` in `plugins/example`, then the driver with `--real`. The completion after `SinOsc.` lists `ar, kr`, and the hover starts with `SinOsc : PureUGen`.
- The Node bridge with the sclang of another IDE: the script, the bridge, then the driver with `--real`. The same completion and hover, and a signature help after `SinOsc.ar(`. The fake client logs no message that the editor caused.
- The real app, through `app.sh start`: the completion and the hover of part A, against the Rust bridge, with `lspPort` from the app.
- With `lsp.enabled` false in `plugin.config.ts`: `/lsp` answers 404, and the page starts no language client.
