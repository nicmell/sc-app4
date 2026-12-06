# Plan: part A, the language server over a TCP connection of the Rust bridge

## Context

This is part A of `plans/lsp-tcp.md`, which holds the analysis and the measurements of 2026-12-06. Another session implements it.

Today the language server of the editor travels inside the RPC:

- The page sends each LSP message as an `lsp.message` request, and sclang sends each one back as an `lsp` notification.
- A long message travels in parts of 30,000 bytes, because a UDP datagram holds at most 65,507 bytes.
- `RPC.quote` escapes each message of the language server one character at a time. A completion of 67,473 bytes, after `SinOsc.`, costs about 10 ms of escaping in sclang.

After part A, the language server of the app has a channel of its own:

- sclang dials a TCP port of the Rust bridge, and the LanguageServer quark writes its stream on that connection.
- The page reaches the stream through a WebSocket at `/lsp` of the Rust bridge.
- The limit of 64 KB, the parts, the escaping, `lsp.message` and the notification `lsp` go.

The user decided on 2026-12-06:

- Only the Rust bridge of the app gets the channel. The development of a plugin uses SC IDE, which has its own language server. The Node bridge does not change. Later, `plans/lsp-node-bridge.md` gives the channel to the Node bridge too.
- An object `lsp` in the configuration of the app sets the channel, with the keys `enabled` and `port`.
- No token for now.

## Facts

### sclang and TCP

Measured on 2026-12-06 with sclang 3.14.1 on macOS:

- sclang cannot listen on TCP. `NetAddr.connect` dials a server, and returns once it is connected. The connection then carries data both ways.
- sclang reads TCP as OSC: each packet comes after its length in 4 bytes, big-endian. An OSC message of 200,000 bytes arrived whole at an `OSCdef`.
- On a connected `NetAddr`, `sendRaw` writes its bytes with no length before them. `sendMsg` writes an OSC packet after its length.
- An OSC string arrives in sclang as a Symbol, which sclang keeps until it exits. So text for sclang travels as a blob.
- sclang has no primitive that turns a blob into a String. For 60,000 bytes, `String.newClear` with a loop of `put` takes 1.95 ms, and `collectAs(_.asAscii, String)` takes 3.63 ms.
- sclang does not see a drop:
  - After a close by the other end, `isConnected` stays `true`, the handler of `connect` never runs, and a send raises no error.
  - After a reset, each send posts `ERROR: Error in netAddrSend: Broken pipe`.
- If `connect` fails, sclang prints `NetAddr-Connect failed with exception…` from its C++ code. No code in sclang can silence it.

### The LanguageServer quark

- `LSPConnection` writes each message as `Content-Length: N`, a blank line, then the JSON with a newline at its end, which N counts. `socket.sendRaw` sends it in packets of at most 6,000 bytes.
- It takes a message through `prOnReceived(time, replyAddr, text)`, with the header and the JSON in `text`.
- Its responses have no `jsonrpc` field.
- Its `shutdown` runs `ShutDown.run` and `Server.quitAll`, then exits sclang after 2 s. Its `exit` exits sclang after 1 s.

### The code today

| File | What it does now |
| --- | --- |
| `quarks/RPC/scide_rpc/LSP.sc` | `LSP.start` makes an `LSPConnection` with `LSPSocket` as its socket, adds the providers for the capabilities of the client, and removes those that sc-app leaves out. `LSP.receive` joins the parts of `lsp.message`. `LSPSocket` joins the packets of the quark, and sends each message in `lsp` notifications, in parts. |
| `quarks/RPC/apis/lsp.rpc.scd` | The RPC methods `lsp.available`, `lsp.start` and `lsp.message`. |
| `packages/sclang-rpc/src/lsp.ts` | `LspSession` gives the language client a reader and a writer. It answers `initialize` through `lsp.start`, and `shutdown` itself. It drops `initialized` and `exit`, ends a request after 10 s without an answer, and adds the missing `jsonrpc`. |
| `src/lsp.ts` | Starts a language client for each connection of the page, after `lsp.available`. When the session reports a lost server, it starts a new one, once. |
| `src-tauri/src/lib.rs` | Reads the configuration, starts sclang, then the bridge, and opens the window with `window.__SCLANG_RPC__`. |
| `src-tauri/src/bridge.rs` | An axum router with `/plugins/`, `/plugins/{*path}`, and a fallback. The fallback turns a request on any other path into the WebSocket of the RPC. A new client of that WebSocket closes the old one with 4002. |
| `src-tauri/src/config.rs` | `load_or_create` reads `config.json`, writes back the missing keys, and checks each value. |
| `src-tauri/src/sclang.rs` | Starts `sclang -i rpc -u <port>` with `SCLANG_RPC_PORT`. |
| `packages/sclang-rpc/test/sclang/harness.ts` | Starts sclang with `SCLANG_RPC_PORT`, plus the `env` of its options. |

## Design

### The configuration

`config.json` gets an object:

```json
"lsp": { "enabled": true, "port": 57132 }
```

- `enabled` is a boolean, `true` by default.
- `port` is the TCP port of 127.0.0.1 where the Rust bridge waits for sclang, 57132 by default. It must be from 1 to 65535, and differ from `wsPort`. Port 0 is refused: the free port that it picks can be `wsPort`, which the bridge binds after it.
- The app writes back a missing `lsp`, or a missing key in it, with its default, as it does for the other keys.

### The start of the app

1. The app reads the configuration.
2. With `lsp.enabled`, it binds a TCP listener on `127.0.0.1:<lsp.port>`, before it starts sclang. If the port is busy, it logs `lsp: port <port> is busy: the language server stays off`, and goes on without the channel.
3. It starts sclang. With a listener, sclang gets `SCLANG_LSP_PORT=<port>` in its environment.
4. It starts the bridge. If the app has a listener, the bridge gets it.

### A session

```mermaid
sequenceDiagram
  participant Page
  participant Bridge as Rust bridge
  participant Sclang as sclang
  Page->>Sclang: lsp.available, through the RPC
  Sclang-->>Page: true
  Page->>Bridge: WebSocket at /lsp
  Page->>Sclang: lsp.start with the capabilities of the client, through the RPC
  Sclang->>Bridge: TCP connection to 127.0.0.1:SCLANG_LSP_PORT, at the first lsp.start
  Sclang-->>Page: the capabilities of the server
  Page->>Bridge: an LSP message, as one text message
  Bridge->>Sclang: /lsp with the message in a blob, after its length in 4 bytes
  Sclang->>Bridge: Content-Length, then the JSON, in a raw stream
  Bridge-->>Page: the JSON, as one text message
```

### The rules of the channel

sclang:

- If the LanguageServer quark is installed and `SCLANG_LSP_PORT` is set, `lsp.available` is true.
- The first `lsp.start` dials the port, and gives the connected `NetAddr` to `LSPConnection` as its socket. A later `lsp.start` returns the same capabilities, as today.
- An `OSCdef` on `/lsp` turns the blob into a String, and hands it to `prOnReceived` after its `Content-Length`.
- The connection lives as long as the class library. A recompile drops it, and the next `lsp.start` dials again.

The Rust bridge:

- It keeps one connection of sclang. While that connection is open, it closes every new one at once. At a recompile, sclang closes its connection before it dials again, so the bridge sees the end of the old connection first. sclang does not see a connection that the bridge closes. If a stray connection, such as `nc -z`, replaced the open one, the language server stays off until a recompile.
- It keeps one client of `/lsp`. A new client closes the old one with 4002.
- From sclang, it cuts the stream at each `Content-Length`, and sends each JSON to the client as one text message. Without a client, it drops the message. A header without `Content-Length`, a header over 1,024 bytes or a message over 64 MiB ends the connection of sclang.
- To sclang, it sends each text or binary message of the client as the OSC message `/lsp ,b`, after its length in 4 bytes. Until sclang connects, it keeps the messages, in order. When the client goes, or another client takes its place, it drops them. A client that another client replaced sends nothing more to sclang.
- If the listener fails to accept a connection, the bridge logs the error, waits 1 s and goes on.
- When the connection of sclang ends, it closes the client of `/lsp` with 1011.
- Without the channel, `/lsp` answers 404. Without that route, the fallback turns `/lsp` into the WebSocket of the RPC, and the page then replaces its own RPC client.
- It reads no JSON: it only frames the messages.

The page:

- It opens `/lsp` only after `lsp.available` says true. So it never opens `/lsp` on the Node bridge, whose sclang has no `SCLANG_LSP_PORT`: the command `sclang` of the CLI removes it from the environment of sclang. The Node bridge turns every path into the WebSocket of the RPC.
- The session keeps answering `shutdown` itself, keeps dropping `initialized` and `exit`, keeps the timeouts, and adds `jsonrpc`.
- A close of `/lsp` counts as a lost server, so the page starts a new language client once, as today.

### What goes

- `LSPSocket`, `LSP.receive`, and the RPC method `lsp.message`.
- The notification `lsp`, with its field `more`.
- `splitUtf8` and `PART_BYTES` in `packages/sclang-rpc/src/lsp.ts`.
- The rule of the parts of 30,000 bytes, in `docs/bridge.md` and `docs/rpc.md`. A response of the RPC over 65,507 bytes still becomes the error -32004.
- The protocol of the RPC goes from 6 to 7, in `RPC.sc` and in the type `Info` of `protocol.ts`.

## Workflow

- Branch `feat/lsp-tcp`, from `main`. Implement every step on Opus 5.5 at max effort, with no subagent but the reviewer.
- Each step ends with its checks and one commit. Then report in a few lines and go on. If a check fails in a way that this plan does not foresee, stop and ask.
- Before each compile or build, read `ps` and `memory_pressure -Q`. Time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, read which processes listen on 1420, 1430, 3001, 57131, 57132 and UDP 57120. If a process that this session did not start holds one, stop and ask.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`, which `TODO.md` describes. "The smoke test passes" means every other check.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch. Fix what it finds, then open the PR and merge it with `gh pr merge --merge`.
- At the end, remove the JS and TS build outputs.

## Steps

### Step 0: the plans

If `plans/lsp-tcp.md` and this plan are not in the branch yet, commit them in one commit.

### Step 1: the channel in the Rust bridge

- `lib.rs` passes no listener yet, so that this commit builds with no warning.
- A new module, `src-tauri/src/lsp.rs`, holds the channel:
  - the task that accepts the connections of sclang on the listener.
  - the framing in both directions, and the queue.
  - the handler of the WebSocket at `/lsp`.
- `bridge::start` takes the listener as an `Option`. The router gets `/lsp` before the fallback, with 404 without the channel.
- Tests with a fake sclang over TCP, and a client `tokio-tungstenite`:
  - a text message of the client reaches sclang as `/lsp ,b`, after its length.
  - two messages of sclang in one write, and one message across several writes, reach the client as one text message each.
  - a message of 100 KB, in both directions.
  - the messages of the client before sclang connects, in order.
  - a second client closes the first one with 4002.
  - a second connection, while sclang is connected, closes at once, and sclang keeps the channel.
  - a client that another client replaced sends nothing to sclang.
  - the decoder refuses a header or a body over its limits.
  - the end of the connection of sclang closes the client with 1011.
  - without the channel, `/lsp` answers 404, and the WebSocket of the RPC still works.

### Step 2: the configuration and the start of the app

- `src-tauri/src/config.rs`:
  - `Config` gets `lsp`, with `enabled` and `port`, and the defaults of the design.
  - `load_or_create` writes back a missing `lsp` or a missing key in it.
  - It checks that `lsp` is an object, `enabled` a boolean, and `port` a port number from 1 to 65535, other than `wsPort`. Each error names the file, as the other checks do.
- `src-tauri/src/sclang.rs`: `start` takes the port of the language server as an `Option<u16>`, and sets `SCLANG_LSP_PORT` with it.
- `src-tauri/src/lib.rs`: binds the listener before `sclang::start`, as in the design, and passes it to `bridge::start`. It logs `lsp: sclang dials 127.0.0.1:<port>`, or the busy port.
- Tests in Rust:
  - the defaults that `load_or_create` writes back, and a missing key inside `lsp`.
  - the errors of `lsp`, `enabled` and `port`.
  - the environment of the fake sclang, with and without the port.
- `docs/app.md`: the two keys in the table of the configuration, and the steps of the start.

### Step 3: the quark

- `quarks/RPC/scide_rpc/LSP.sc` follows the rules of sclang above:
  - The `OSCdef` turns the blob into a String with `String.newClear` and a loop of `put`, the fastest way measured.
  - Try the `NetAddr` of the connection as the `srcID` of the `OSCdef`. Then a datagram on `/lsp` from the UDP port cannot reach the language server. If sclang does not match it, leave `srcID` out, and write the reason in the PR.
  - If `connect` fails, `lsp.start` fails with -32000 and `cannot reach the language server at 127.0.0.1:<port>`.
- `quarks/RPC/apis/lsp.rpc.scd`: `message` goes.
- `quarks/RPC/classes/RPC.sc`: the protocol becomes 7.
- `packages/sclang-rpc/test/sclang/lsp.test.ts`: a helper in the test plays the Rust bridge. It listens on TCP, gives its port to sclang through `env`, writes `/lsp ,b`, and cuts the stream at `Content-Length`. The tests check these:
  - `lsp.available` is false without `SCLANG_LSP_PORT`, and true with it.
  - A hover, through the helper.
  - A completion after `SinOsc.`, larger than 65,507 bytes, arrives as one message.
  - After `thisProcess.recompile`, a new `lsp.start` dials again.
  - The test "the lsp session runs over the real bridge" goes. Step 4 brings it back over the new channel.
- Between this step and step 5, the language client of the page fails. The checks of part A come after step 5.

### Step 4: `sclang-rpc`

- `packages/sclang-rpc/src/lsp.ts`:
  - A type `LspChannel`, with `send(text)`, `onMessage`, `onClose` and `close`.
  - `websocketChannel(url)` opens a WebSocket, and resolves once it is open.
  - `LspSession` takes the RPC client and a channel. It keeps the rules of the page, and drops the parts and the stray errors -32003.
- `packages/sclang-rpc/src/protocol.ts`: `lsp.message` and the notification `lsp` go, and `protocol` becomes 7.
- `packages/sclang-rpc-bridge/src/plugin.ts`: `SDK_VERSION` becomes 5, because `sclang-rpc` is a shared module of the plugins, and `LspSession` now takes a channel.
- `packages/sclang-rpc-bridge/src/sclang.ts`: the command `sclang` removes `SCLANG_LSP_PORT` from the environment of sclang, with a test of the CLI.
- `packages/sclang-rpc/test/unit/lsp.test.ts`: the tests of the session run over a fake channel. The tests of the parts go.
- `packages/sclang-rpc/test/sclang/lsp.test.ts`: the session runs over a channel on the helper of step 3, with `initialize`, a hover, `shutdown` and a second `initialize`.
- The checks of `hello` that expect the protocol 6 now expect 7.

### Step 5: the page

`src/lsp.ts` opens the channel after `lsp.available`, at `/lsp` of the URL in `window.__SCLANG_RPC__`, and gives it to `LspSession`. If the channel does not open, the page starts no language client, and logs a warning, as it does today when a start fails.

### Step 6: docs and the skill

- `docs/bridge.md`: a section on the channel of the language server in the Rust bridge, with its rules. The line on the parts goes.
- `docs/rpc.md`: `lsp.available` and `lsp.start` as in the rules, the end of `lsp.message`, of `lsp` and of the parts, and the protocol 7.
- `docs/architecture.md`: the TCP connection from sclang to the Rust bridge, in the diagram of the app.
- `CLAUDE.md`: the line on the language server names the channel.
- `packages/sclang-rpc/README.md`: `LspSession` takes a channel.
- `.claude/skills/run-sc-app/SKILL.md`:
  - The flow "Editor against the real sclang" runs on the Node bridge, which has no language server. Its note on the hover moves to a check against the bridge of the real app.
  - The numbers of tests.

## Checks of part A

- `npm test`, `cargo test`, `npm run test:sclang` and `npm run build` pass.
- The smoke test passes.
- The real app, through `app.sh start`:
  - `tauri-dev.log` shows the line of the dial, and no `Broken pipe`.
  - The driver against the bridge of the app: `SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.mjs repl --real`, with `SC_APP_WS_PORT` at its default, 57131. It types `SinOsc.`, reads the list of the completion, and reads a hover with Meta+K, then Meta+I. The window of the app then shows that another window took the bridge.
  - After `thisProcess.recompile` from the editor, the language client comes back.
  - With `lsp.enabled` set to false, the editor works, with no language client.
  - With the port of `lsp` held by another process, the log names the port, and the editor works with no language client.

## Verification

- In tests: the configuration, the channel of the Rust bridge, the quark through the helper, the session over a fake channel, and a completion over 64 KB.
- In use: the completion and the hover in the page of the app, against the Rust bridge, after a recompile too.
