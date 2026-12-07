# Plan: one Rust bridge for the app and the CLI, which runs sclang on one WebSocket

## Context

Today two bridges follow the contract of `docs/bridge.md`. The Rust bridge of the app is `src-tauri/src/bridge.rs`, with `lsp.rs` and `stdio.rs`. The Node bridge of the CLI is `packages/sclang-rpc-bridge/src/bridge.ts`, with `lsp.ts`. The app starts sclang at its own start (`src-tauri/src/lib.rs:61`), and the command `sclang` of the CLI runs sclang in a terminal. A page reaches sclang through two WebSockets: one for the RPC and the notification `stdio`, and `/lsp` for the language server.

On 2026-12-07 the user asked for three changes:

1. The Rust bridge moves to a crate of its own, in `crates/bridge`, without the routes of the plugins.
2. An addon of that crate for Node, built with napi-rs (https://napi.rs/), becomes the bridge of `sclang-rpc-bridge`.
3. When the WebSocket opens, the bridge starts sclang. When the WebSocket closes, the bridge stops it. All the traffic travels on that one WebSocket, the language server included. The protocol becomes OSC messages such as `/start`, `/stop`, `/stdio`, `/lsp` and `/rpc`.

The user also decided:

- napi-rs, and not a binary that the CLI spawns.
- `ServeDir` of tower-http serves the files of the built page of a plugin, in place of sirv.
- The built server of a plugin, `dist/server`, runs only on the platform that built it: darwin-arm64.

The plan has three phases, each with its branch and its PR. The new protocol comes last, after the addon, so that it has one implementation for both hosts.

## Facts

Measured on 2026-12-07, or read in the code of that day:

- napi 3.16.3, napi-derive 3.7.2 and napi-build 2.7.0 came out on 2026-11-23. @napi-rs/cli 3.11.1 came out on 2026-11-24.
- A Node process whose only listeners are SIGINT and SIGTERM exits at once. The threads of an addon do not keep it alive either: phase 2 measures it.
- Node 24 leaves fd 1 blocking, for a pipe and for a terminal, also after a write to `process.stdout`. So a thread of the addon can echo the output of sclang to fd 1 and fd 2, as the app does.
- `src-tauri/Cargo.lock` holds tower-http 0.6.11, with mime, httpdate, percent-encoding and tokio-util. The feature `fs` of tower-http also needs http-range-header and mime_guess, which the lock does not hold.
- Cargo reads the profiles only in the manifest at the root of a workspace, and the profile of one package cannot set `panic`. The release profile of the app has `panic = "abort"`.
- Until 2026-12-09, the regeneration of the lock with `--publish-time` fails (`CLAUDE.md`). Until then, each new crate needs the manual check of its publish date.
- The Rust bridge has no stop: it stops with the runtime that started it (`src-tauri/src/bridge.rs:74`). The runtime of napi-rs lives as long as the process.
- `sclang-rpc-bridge dev` closes the bridge and starts it again at each change of `plugin.config.ts` (`packages/sclang-rpc-bridge/src/dev.ts:13`). A test expects the old port free after the restart (`packages/sclang-rpc-bridge/test/cli.test.ts:120`).
- The list of the plugins holds absolute URLs with the port of the bridge (`src-tauri/src/bridge.rs:106`), and port 0 picks a free port.
- A test runs a copy of `dist/server/index.mjs` from another folder (`test/build.test.ts:20`). Another expects `EADDRINUSE` in the message of a busy port (`test/cli.test.ts:87`), where Rust says `Address already in use (os error 48)`.
- `lsp.start` takes the TCP port of the bridge, and `LSP.start` dials 127.0.0.1 at that port (`quarks/RPC/classes/LSP.sc:20`).
- The answer to `hello` holds the pid of sclang (`packages/sclang-rpc/src/protocol.ts:71`). The page evaluates the `main` of the plugins once per page (`src/plugins/mains.ts:25`).
- The flow "Plugin in the browser" of run-sc-app reloads the page alone, and expects the state of sclang to stay (`.claude/skills/run-sc-app/SKILL.md:148`). Its code reaches sclang through a named pipe on the stdin of the command `sclang` (`SKILL.md:131`).
- A class library that does not compile makes sclang exit at its start (`plans/stdio.md`).
- `sclang.rs` refuses a busy UDP port before it starts sclang (`src-tauri/src/sclang.rs:31`).

## Design

### The crate

`crates/bridge` holds the library `sclang-bridge`. Phase 1 moves `bridge.rs`, `lsp.rs` and `stdio.rs` into it, with their tests. Phase 3 moves `sclang.rs` too.

- The host binds the TCP listener of the WebSocket, and passes it to `start`. The app already does that with the listener of the language server. So the host knows the port before it builds its routes.
- The host passes its own routes, and the crate merges them. The app passes `GET /plugins/` and `GET /plugins/<path>`, which stay in `src-tauri/src/plugins.rs`.
- With the feature `files`, which only the addon enables, the host can pass a folder. `ServeDir` serves it to `GET` and `HEAD`, with `Cache-Control: no-cache`.
- Any other request with an upgrade becomes the WebSocket. Any other request without one gets 426.
- `Bridge::stop` closes the client with 1001, ends the tasks of the bridge, and returns once the port is free. The graceful shutdown of axum waits for the HTTP connections, but a WebSocket runs in a task of its own after its upgrade. So each task of a client gets a stop signal too.
- The events go to a callback, as today.

### The addon

`crates/bridge-node` is a cdylib with napi-rs: a dynamic library that Node loads. The bridge runs on the tokio runtime of napi-rs.

- `startBridge(options, onEvent)` binds the port of the WebSocket and the port of the language server. Then it starts the bridge, and resolves with `port`, `lspPort` and `lspError`. A busy port of the language server leaves the channel off, as in the Node bridge of today.
- The events reach JavaScript through a ThreadsafeFunction, which keeps the process alive from the start to `close()`. One `Mutex<Option<…>>` holds it. `close()` stops the bridge, then empties it, so a task that outlives the stop cannot keep the process alive.
- The error of a failed start names the code of the error of the system, such as `EADDRINUSE`.
- The profile `release-node` inherits `release`, with `panic = "unwind"`. With `abort`, one panic in the bridge ends the CLI.
- `cargo build` builds the addon, and a script copies it to `packages/sclang-rpc-bridge/native/sclang-bridge.node`, which git ignores. `native/index.d.ts` holds its types, by hand. So the repo does not need `@napi-rs/cli`, which generates the types but also loaders for other platforms.

### `sclang-rpc-bridge` on the addon

- `src/bridge.ts` keeps `startBridge`, `bridgeOptions`, `BridgeEvent` and the listeners of `onEvent`, over the addon. `src/lsp.ts` goes. `sirv` leaves the package, and `ws` stays only for the tests.
- `build` puts the addon next to the bundle of the server, which loads it from there. Phase 2 measures the way: `new URL(…, import.meta.url)`, with which Rspack copies the file, or an external of type `node-commonjs` and a copy.
- The package builds a debug addon before its tests. `npm run build:packages` builds the debug addon, and `npm run build` the release addon.

### The protocol on one WebSocket

From phase 3, each message of the WebSocket is one binary OSC message, both ways. Its address names its channel.

From the client to the bridge:

| Message | The bridge |
| --- | --- |
| `/rpc ,b` and a JSON request | sends the message to sclang as one datagram, as it is. |
| `/lsp ,b` and an LSP message | writes the message on the TCP connection of the language server, after its length in 4 bytes. Until sclang dials, it keeps the message. |
| `/stdio ,b` and bytes | writes the bytes to the stdin of sclang. It replaces `/stdio/send`. |
| `/start` | starts sclang, unless it runs. |
| `/stop` | stops sclang. |
| Any other message | sends it to sclang as one datagram, as today. |

From the bridge to the client:

| Message | When |
| --- | --- |
| `/rpc ,b` and a datagram | At each datagram of sclang: a response or a notification of the RPC, one line of JSON. The notification `unreachable` comes the same way. |
| `/lsp ,b` and an LSP message | At each message of the language server. |
| `/lsp/closed` | When the TCP connection of the language server ends, as at a recompile. The page then starts a new language client. |
| `/stdio ,b` and lines of JSON | At each chunk of the output, one line per chunk: `{"stream":"out","seq":12,"text":"-> 3\n"}`. The lines of the chunks that leave together share messages of about 64 KB, as today. |
| `/start ,i` and the pid | When sclang starts, at the open of a client while sclang runs, and in answer to a `/start` while it runs. |
| `/stop ,s` and the reason | When sclang exits, with its code or its signal, and when it cannot start, as on a busy UDP port. |

- `/rpc`, `/lsp` and `/stdio` carry their payload as a blob. The bridge never parses the JSON of the RPC or of the language server.
- The message `/lsp` of the client holds the bytes that sclang reads over TCP after the length. So the bridge only adds the length, where today it builds the whole packet.
- A `/lsp` or a `/stdio` whose blob does not fit the message goes nowhere, and the log says so.
- The language server keeps its TCP connection, which sclang dials at `lsp.start`. The page keeps `lspPort` from its host. The quark does not change.
- A message of the WebSocket can hold 64 MiB and 1 KiB, so that an LSP message of 64 MiB fits with its OSC header.
- At the open of a client, the bridge sends the newest 256 KiB of the ring of the output. Then it sends `/start` with the pid, or it starts sclang first.
- The bridge keeps one client, and a new client closes the old one with 4002, as today. The routes `/lsp` and `/stdio/send` go.

### The life of sclang

From phase 3, the bridge owns sclang, in both hosts, and `sclang.rs` moves into the crate.

```mermaid
stateDiagram-v2
  state "stopped" as stopped
  state "running" as running
  state "stopping" as stopping
  [*] --> stopped
  stopped --> running: a client opens, or /start
  stopped --> stopped: the start fails, and /stop says why
  running --> stopping: /stop, the end of the grace, or the stop of the bridge
  running --> stopped: sclang exits by itself, and /stop gives its code
  stopping --> stopped: sclang exits, or the kill after 5 s
```

- A client that opens starts sclang, unless it runs. A client that replaces another takes the running sclang, with no restart.
- A client whose upgrade ends during a stop of the bridge gets 1001, and starts no sclang. Its task can run after `stop` returns.
- After the last client closes, sclang runs for a grace of 5 s, then stops. A client that opens within the grace keeps it. So a reload of the page does not restart sclang, quit scsynth and compile the class library again. Phase 3 measures the time of a reload, and sets the grace from it.
- `/stop` stops sclang at once, and `/start` starts a new one. A `/start` during a stop waits for its end.
- When sclang exits by itself, after `0.exit`, a crash or a class library that does not compile, the bridge sends `/stop` with its code. Nothing starts it again: the page offers the start.
- A stop closes the stdin of sclang, which then runs `ShutDown`, quits scsynth and exits. After 5 s the bridge kills it, as the app does today.
- The stop of the bridge stops sclang: at the exit of the app, and at `close()` in Node.
- Before each start, the bridge refuses a busy UDP port, as `sclang.rs` does today. The error goes to the client in `/stop`.
- The bridge waits for sclang with `std::process` and `try_wait`, as `sclang.rs` does today, and not with `tokio::process`. tokio waits for SIGCHLD, which libuv also handles in a Node process.
- The ring of the output lives as long as the bridge, across the processes of sclang. Its `seq` keeps rising, so a page still drops the chunks that it already showed.
- The stdio is always on, so the key `stdio.enabled` goes. A `config.json` that holds it keeps it, and the app ignores it, as it does with `plugins`.
- When sclang stops, the bridge drops the LSP messages that wait for its dial.

### The hosts

From phase 3:

- The app reads its configuration, binds both listeners, starts the bridge with the path and the UDP port of sclang, and opens the window. It no longer starts sclang. `window.__SCLANG_RPC__` is `{ url, lspPort }`, without `stdio`. At its exit, the app stops the bridge, which stops sclang.
- When a page connects, `sclang-rpc-bridge dev` and the built server start sclang through the bridge. sclang is `SCLANG`, else the sclang of SuperCollider.app. It runs in the folder of the CLI, so `"main.scd".load` still finds the file of the plugin. Its output goes to the terminal.
- `dev` writes its own stdin to the stdin of sclang. So a terminal or a pipe can still evaluate code, as with the command `sclang`. While no sclang runs, those bytes go nowhere, and the log says so.
- The command `sclang` of the CLI and `npm run sclang` go.

### The page

From phase 3:

- In `sclang-rpc`, the WebSocket transport decodes each OSC message, and gives it to its channel. `/rpc` goes to `SclangClient`, `/stdio` to the listeners of the output, `/lsp` and `/lsp/closed` to an `LspChannel`, `/start` and `/stop` to the status. `SclangClient` reads the same lines as today, so the UDP transport of the tests with sclang still works.
- `Connection` gets `start()` and `stop()`. It gets the status `starting`, from `/start` to the answer of `hello`, and the status `stopped`, with the reason of `/stop`.
- `src/connection.ts` always evaluates through stdin: the branch with `eval` goes.
- `src/lsp.ts` makes its `LspChannel` from the connection, and no longer opens `/lsp`.
- The status bar shows the new states, with a button that starts or stops sclang.
- The output panel shows a line at each `/start` and `/stop`.
- `evaluateMains` runs the mains at the first answer of each new sclang, by its pid, and not once per page.

### What changes for the user

- A reload keeps sclang. A closed window, or a closed page of a plugin, stops sclang after the grace.
- The status bar starts and stops sclang, and shows why it stopped.
- The page of a plugin alone gets the output of sclang, and the same start and stop.
- A plugin developer runs `npm run dev:plugin` only, without `npm run sclang`.
- Any web page that reaches the bridge can start and stop sclang. `eval` already gives it more, so the warning of `docs/bridge.md` grows by one line.

## Decisions

The user took decisions 1 to 3. This plan takes the others, which the user reviews with it.

1. The addon comes from napi-rs. (user)
2. `ServeDir` serves `files`. The files then come with `Last-Modified`, where sirv sent an ETag, and `ServeDir` honors `Range`, which the Node bridge ignores today. (user)
3. `dist/server` runs on darwin-arm64 only. (user)
4. The order: the crate, then the addon with the protocol of today, then the new protocol. In another order, the TypeScript bridge gets the new protocol first, then goes.
5. One Cargo workspace at the root, for `src-tauri`, `crates/bridge` and `crates/bridge-node`, with one `Cargo.lock`, one `target/` and the profiles.
6. Every message of the WebSocket is one OSC message, both ways. `/rpc`, `/lsp` and `/stdio` carry blobs. The bridge answers with the addresses of the commands: `/start` with the pid, and `/stop` with the reason.
7. One more address than the five of the request: `/lsp/closed`. A recompile ends the connection of the language server but not sclang, and the page must then start a new language client.
8. A grace of 5 s after the last client, which phase 3 measures.
9. No restart after sclang exits by itself.
10. The stdio is always on, and `stdio.enabled` goes.
11. The language server keeps its TCP connection, and `lsp.start` its `port`, so the quark does not change. A variable that the bridge gives sclang can replace the `lspPort` of the page. But `plans/lsp-generic.md` removed that variable, so it waits for a decision of its own.
12. `dev` writes its stdin to sclang, in place of the command `sclang`.
13. cargo and a copy script build the addon, without `@napi-rs/cli`.
14. The tests of the crate run a fake sclang, a small binary of the crate. It binds the UDP port of `-u`, answers each datagram, posts lines, and exits at the end of its stdin. The tests of the addon run a fake in Node.

## Risks

- The CLI needs the Rust toolchain on each machine that runs it. `build:packages` runs cargo: under a second with nothing to compile, and up to about a minute cold in release. The app with Tauri took 49 to 78 s with LTO.
- A copy of `dist/server` without the file of the addon does not start.
- The stop of a bridge in a process that goes on is new code. A task that it misses keeps a port or the Node process alive. The tests of `stop`, and of a Node process that exits after `close()`, cover it.
- The language server shares the WebSocket with the RPC, so a large LSP message delays the responses behind it by the time of its send.
- A page of a plugin left open in a browser keeps sclang running.
- Two bridges on the same UDP port of sclang, such as the app and `dev`: the second start fails, and `/stop` says that the port is busy. Today the app refuses to start.

## Workflow

- Each phase has its branch: `feat/bridge-crate`, `feat/bridge-napi` and `feat/bridge-sclang`. Each branch starts from `main` after the PR of the phase before it merges. Implement every step on Opus 5.5 at max effort, with no subagent but the reviewer.
- Each step ends with its checks and one commit. If a check fails in a way that this plan does not foresee, stop and ask.
- Before each compile or build, read `ps` and `memory_pressure -Q`. Time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, read which processes listen on 1420, 1430, 3001, 57131, 57132 and UDP 57120. If a process that this session did not start holds one, stop and ask.
- New crates: until 2026-12-09, add them with `cargo update --workspace`, and check the publish date of each new crate in the crates.io index. From 2026-12-09, regenerate the lock with the command of `CLAUDE.md`, at the root.
- Before each PR, the agent `nick-rules:reviewer` reviews the branch. Fix what it finds, then push the branch and open the PR. The user merges it.

## Phase 1: the crate

Branch `feat/bridge-crate`. The app runs the same bridge, from the crate, with no change of behavior.

Implemented on 2026-12-07. Steps 2 and 3 landed as two commits, so that each one compiles: the move with the app on the crate, then `Bridge::stop`. The real app ran from the crate: the routes answered, and the headless page got `-> 3`, the hover, and the ring once after a reload. The user then asked to go on without the app, so the completion went unchecked.

### Step 0: the plan

Commit this plan in the branch.

### Step 1: the workspace

- A `Cargo.toml` at the root, with the member `src-tauri` and the release profile of `src-tauri/Cargo.toml`.
- `git mv src-tauri/Cargo.lock Cargo.lock`, and `/target` in `.gitignore`. The old `src-tauri/target` can go.
- Checks: `cargo test --workspace`, and `app.sh start` builds and runs the app from `target/`.

### Step 2: `crates/bridge`

- `git mv` of `bridge.rs`, `lsp.rs` and `stdio.rs` into `crates/bridge/src`, with their tests. `plugin_list`, `plugin_file` and their tests stay in the app.
- `start` takes the bound listener and the routes of the host.
- `Bridge::stop`.
- Tests:
  - a route of the host answers, a request without an upgrade elsewhere gets 426, and an upgrade elsewhere is the WebSocket.
  - `stop` closes the client of the RPC and the client of `/lsp` with 1001.
  - right after `stop`, a new bridge binds the same port.
- Checks: `cargo test --workspace` and `cargo clippy --workspace --all-targets`.

### Step 3: the app on the crate

- `src-tauri` depends on `crates/bridge` by its path.
- `lib.rs` binds the port of the WebSocket, and passes the routes of the plugins, which `plugins.rs` builds. `plugins.rs` takes the tests of the routes from `bridge.rs`.
- `sclang.rs` takes `StdinWriter` from the crate.
- Checks: `cargo test --workspace`, the smoke test of run-sc-app, and the real app through `app.sh start`. The example plugin loads, Cmd+Enter on `1 + 2` shows `-> 3`, the hover of `SinOsc` shows, and a reload shows the output again.

### Step 4: the docs

- `docs/bridge.md` and `docs/architecture.md`: the crate.
- `CLAUDE.md`: the lock and `cargo test` at the root, and where the bridge is.
- The skill run-sc-app: the cargo commands at the root.

## Phase 2: the Node bridge on the crate

Branch `feat/bridge-napi`. The Node bridge becomes the addon, with the protocol of today.

Implemented on 2026-12-07, with three changes to the text below:

- `files` is a plain field and dependency of the crate, not a feature. `cargo test --workspace` unifies the features of the members, so a field behind a feature broke the app.
- `src/native.ts` holds the types of the addon, and loads it with `process.dlopen` from `import.meta.dirname`. No `native/index.d.ts`.
- Each event carries its text from the crate, so the CLI lost its own copy of the words.

### Step 1: the first addon, and its measurements

- `crates/bridge-node`, with `startBridge`, the events and `close()`.
- Measure:
  - `node` on a script that only starts the bridge keeps running, and exits after `close()`.
  - a start on the same port right after `close()` works.
  - a bundle of the server, as `sclang-rpc-bridge build` makes it, loads the addon next to it, from a copy of `dist` in another folder. Try `new URL(…, import.meta.url)` first.
- The results fix steps 2 and 3. If one fails, stop and ask.

### Step 2: the rest of the addon

- The feature `files` of the crate, with `ServeDir`. A method other than `GET` and `HEAD` gets 426, as today.
- The code `EADDRINUSE` in the error of a busy port, the profile `release-node`, `native/index.d.ts` and the copy script.
- Tests of `files` in the crate: `/` gives `index.html`, a file comes with its type, `If-Modified-Since` gets 304, a path outside the folder gets 404, and `POST` gets 426.

### Step 3: `sclang-rpc-bridge` on the addon

- `src/bridge.ts` over the addon. `src/lsp.ts` goes, `sirv` leaves the package, and `ws` moves to the devDependencies.
- `build` puts the addon next to the bundle of the server.
- The scripts: `build:native` builds the debug addon. `build:packages` and the tests run it first, and `npm run build` builds the release addon.
- Tests: the tests of the CLI and of `build` stay. In `bridge.test.ts` and `lsp.test.ts`, only the tests of the binding stay:
  - the start, its port and the events.
  - `close()`, and the free port after it.
  - `lspError`, `files` and `EADDRINUSE`.
  - a process that exits after `close()`.
- The tests of the contract go, because the tests of the crate own it. The tests of the workarounds for ws and sirv go too.
- Checks: `npm test`, `npm run build`, and the flows "Editor against the real sclang" and "Plugin in the browser" of run-sc-app.

### Step 4: the docs

- `docs/bridge.md`: one bridge, in the app and in the addon, and the files with `ServeDir`.
- `docs/plugins.md`: the addon next to the server. `docs/development.md`: the Rust toolchain for the CLI.
- The README of `sclang-rpc-bridge`, and `CLAUDE.md`.

## Phase 3: the bridge runs sclang, on one WebSocket

Branch `feat/bridge-sclang`.

Implemented on 2026-12-07, in two commits for the protocol: first the OSC framing on one WebSocket, with the hosts as they were, then the life of sclang. The flows of run-sc-app with the command `sclang` checked the framing first. The measurements of step 1:

- The page of the app reconnected 21 to 226 ms after a reload. The page of a plugin alone reconnected 9 to 10 ms after it. So the grace stays at 5 s.
- The dev server of Rsbuild reads a terminal for its shortcuts, and stops at the end of its stdin once something reads it. So `dev` turns the shortcuts off, and reads only a terminal, a pipe or a socket.
- sclang and scsynth ignore SIGINT, and SIGHUP kills both. So sclang keeps the process group of its host.
- sclang with a file on its command line runs the file, then reads its stdin no more. So the flows evaluate `main.scd` through the stdin of `dev`. The synth of the example has an amplitude of 0, so the flows make no sound.

The changes to the text below:

- The fake sclang is a shell script, with a UDP socket of the test that binds the port after `/start`. Cargo gives the path of a binary only to integration tests.
- The bridge, and not the page, writes a line to the ring at each start and stop. A line of the ring comes once across reloads.
- `/start` goes to the task of the life of sclang, as `/stop` does, and a broadcast carries each change of the state to the client. With an answer from the state of now, a `/start` right after a `/stop` got the old pid, and no new sclang started.
- The bridge no longer checks that a message of the language server is UTF-8, and the WebSocket takes frames of 64 MiB and 1 KiB.
- A spawn copies every descriptor of the process until its exec. So in the parallel tests of the crate, a listener closed during a spawn held its port for 10 to 20 ms.
- At the end of its stdin, `dev` stops: the stdin of a job in the background of a script ends with the script. On macOS, the end of a named pipe does not reach its reader.

The review of the branch changed these too:

- Each line of `/stdio` also carries `ring`, the id of the ring of its bridge. Without it, a page that outlived its bridge dropped the output of the new one, up to the last `seq` of the old one.
- A `/start` that waits while the bridge stops runs nothing. Before, the stop of the bridge sometimes started one more sclang, then waited up to 5 s for it.
- The grace and the delay before the kill are 1 s in the tests of the crate, not 300 ms.
- The version of the contract between the app and a plugin goes to 7: `sclang-rpc` loses `websocketChannel`, `SclangClient.sendStdin` and the notification `stdio`.

### Step 1: measurements

- The time from a reload to the new WebSocket, in the window of the app and in the page of a plugin alone. It sets the grace.
- Whether the dev server of Rsbuild reads a terminal for its shortcuts. If it does, `dev` writes only a pipe to sclang, so that the two never share the bytes of a terminal.

### Step 2: the crate

- `sclang.rs` moves into the crate, with the life of sclang above.
- The OSC messages of the protocol, the channels in the task of the client, `/lsp/closed`, `/start` and `/stop`. The routes `/lsp` and `/stdio/send` go.
- The fake sclang.
- Tests:
  - a client that opens starts sclang, and gets `/start` with its pid, then its banner in `/stdio`.
  - a client that replaces another keeps the pid, and the other gets 4002.
  - sclang stops after the grace, and a client within the grace keeps it.
  - `/stop` sends `/stop` with the reason, and `/start` starts a new pid. A `/start` during a stop waits for it.
  - a sclang that exits by itself sends `/stop` with its code, and nothing starts it again.
  - a busy UDP port and a missing sclang send `/stop` with the error, and run nothing.
  - `/rpc` reaches sclang as it is, and a datagram comes back in `/rpc`. A datagram of 65,000 bytes passes whole both ways. A port where nothing listens gives `unreachable` in `/rpc`.
  - `/stdio` reaches stdin, and a blob that does not fit goes nowhere.
  - `/lsp` reaches the TCP connection with its length, and a message of the language server comes back in `/lsp`. The end of the connection sends `/lsp/closed`. The messages before the dial wait in order, and a stop of sclang drops them.
  - the stop of the bridge stops sclang, closes the client with 1001, and frees the port.
  - after a restart of sclang, `seq` keeps rising.
  - the tests of today for the ring, the writer of stdin and the start of sclang still pass.

### Step 3: the app

- `lib.rs` starts the bridge with sclang, and stops it at exit. `config.rs` drops `stdio.enabled`.
- Tests of `config.rs`: a stored `stdio` stays, and changes nothing.

### Step 4: the addon and the CLI

- The options of sclang: its path and its folder. `writeStdin`, for `dev`.
- `dev` writes its stdin to sclang. The command `sclang`, its test and `npm run sclang` go.
- The events of the life of sclang reach the log of the CLI, in the words of the app.
- Tests with a fake sclang in Node: the start at the open of a client, `close()` stops sclang, and the stdin of `dev` reaches sclang.

### Step 5: `sclang-rpc`

- `codec.ts`: the OSC messages, both ways. `transport.ts`: the channels. `connection.ts`: `start()`, `stop()`, and the states `starting` and `stopped`. `lsp.ts`: an `LspChannel` over the connection, in place of `websocketChannel`. `protocol.ts`: `stdio` leaves the notifications.
- Tests: the bytes of each message, the channels of a transport, the states, and an `LspSession` over the connection.

### Step 6: the page

- `src/connection.ts`, `src/output.ts`, `src/lsp.ts`, the status bar with its button, and `src/plugins/mains.ts`.
- Tests of the mains: they run again for a new pid, and not for a new WebSocket to the same sclang.

### Step 7: the driver of run-sc-app

- The fake bridge speaks the new protocol: OSC both ways, `/start` at the open, and the ring in `/stdio`. The flag `--stdio` goes, because the stdio is always on.
- The flows: no command `sclang`. Code reaches sclang through the stdin of `dev`, once the page shows `ready`.

### Step 8: the docs

- `docs/bridge.md`: the protocol, the life of sclang, and the warning.
- `docs/app.md`: the start, the keys and the status bar. `docs/rpc.md`: `stdio` leaves the notifications.
- `docs/architecture.md`, `docs/plugins.md`, `docs/development.md`, `CLAUDE.md`, the READMEs of the packages and of the quark, and the skill run-sc-app.

### Checks of phase 3

- `cargo test --workspace`, `npm test`, `npm run test:sclang` and `npm run build` pass, and so does the smoke test of run-sc-app.
- The real app, through `app.sh start`:
  - the status bar shows `starting`, then `sclang 3.14.1 · UDP 57120`, and the panel shows the banner.
  - Cmd+Enter on `1 + 2` shows `-> 3`, and completion and hover work.
  - a reload keeps the pid, and shows the output once.
  - the button stops sclang: the status bar and the panel give the reason, and no sclang or scsynth runs. The button starts a new sclang, and the mains run again.
  - `0.exit` gives `stopped`, with code 0.
  - after `thisProcess.recompile`, hover works again.
  - `sclangPath` points to a script that runs sclang with `--include-path` of a folder with a broken class. The panel shows the errors of the compile, and the status bar shows the exit code.
  - the window closes, and after the grace no sclang or scsynth runs.
- The page of a plugin alone, with `npm run dev:plugin`: when the page opens, sclang starts. Code on the stdin of `dev` moves the slider. A reload keeps the state of sclang, and the closed page stops sclang after the grace.
