# Plan: the stdio of sclang through the Rust bridge

## Context

Today:

- sclang inherits the stdout and the stderr of the app (`src-tauri/src/sclang.rs:9`). In a release build, its output is lost (`docs/app.md:32`).
- The output panel shows only the result or the error of each `eval` (`src/connection.ts:20`).

On 2026-12-07 the user chose option B of the design document "sclang-host: implementation plan" (https://claude.ai/artifact/2sQ8Cn29p7ujwVeYCcit2d), tab "Option B: bridge alone":

- The Rust bridge owns the stdio of sclang. It sends each chunk of the output to the page as the notification `stdio`, on the WebSocket of the RPC.
- The page sends `/stdio/send ,b` on the same WebSocket. The bridge writes the blob to the stdin of sclang.
- The editor evaluates through stdin, with the code and a form feed, as SC IDE does. The panel shows all that sclang posts.
- No module in the quark, no TCP channel and no polling. The quark and the protocol of the RPC, 7, do not change.

The user rejected option A, a module of the quark that gets the output through a TCP connection that it dials. The output then went through the interpreter. `OSCFunc.trace(true)` looped, the output of a long evaluation came at its end, and the errors of a failed compile never reached the panel.

The user took the defaults of the tab: a ring of 1 MiB, and the key `stdio.enabled`, true by default.

## Facts

Measured on 2026-12-07 with the sclang of SuperCollider.app 3.14.1, or read in the code of SuperCollider 3.14.1:

- Each `postln` flushes stdout, so the output arrives line by line on a pipe. `post` without a newline waits for the next flush.
- SC errors go to stdout. stderr holds only messages of C++ and Qt.
- A reader of the output that blocks can deadlock sclang. A helper that sent each chunk to sclang over TCP before its next read froze sclang on a 2 MB burst. The same helper with a queue in memory delivered 10 MB whole.
- sclang reads its stdin one chunk at a time, and reads the next chunk only after it interprets the last one (`SC_TerminalClient.cpp:188`). So a write to its stdin waits while sclang is busy.
- Under `-i rpc`, sclang reads raw stdin: 0x0c evaluates the text before it with `interpretPrintCmdLine`, 0x1b evaluates it silently, and 0x18 recompiles. `packages/sclang-rpc/test/sclang/harness.ts` already writes code that way.
- A class library that does not compile makes sclang exit at its start (`SC_TerminalClient.cpp:127`).

## Design

### The configuration

`config.json` gets an object, as `lsp`, with one key:

```json
"stdio": { "enabled": true }
```

- `enabled` is a boolean, `true` by default. With `false`, sclang inherits the stdout and the stderr of the app, and the editor uses `eval`, as before.
- The app writes back a missing `stdio`, or a missing `enabled`, as it does for the other keys.

### A session

```mermaid
sequenceDiagram
  participant Page
  participant Bridge as Rust bridge
  participant Sclang as sclang
  Sclang->>Bridge: stdout and stderr, through the sockets, from its start
  Bridge->>Bridge: each chunk goes to the ring, and to the log of the app
  Page->>Bridge: open the WebSocket
  Bridge-->>Page: the newest chunks of the ring, as notifications stdio
  Page->>Sclang: hello, through UDP, as today
  Page->>Bridge: /stdio/send with the code and a form feed
  Bridge->>Sclang: the bytes, on its stdin
  Sclang->>Bridge: -> and the result, on stdout
  Bridge-->>Page: the notification stdio
```

### The Rust bridge

`src-tauri/src/stdio.rs` holds the output and the writer of stdin:

- sclang gets a pipe for its stdin, and a Unix socket for each of its stdout and its stderr. When the app died, SIGPIPE through a pipe killed sclang before `ShutDown`, so scsynth stayed. The socket of sclang has `SO_NOSIGPIPE`, so that write fails instead.
- One thread for each of stdout and stderr reads at most 8,192 bytes at a time. It never cuts a UTF-8 character: it keeps an incomplete end, at most 3 bytes, for the next read.
- Each chunk gets a number from one counter, which both streams share. The chunk goes to the stdout or the stderr of the app, as before, and to a ring that keeps the last 1 MiB. The readers never wait for the page.
- A thread owns the stdin of sclang, and writes the bytes that it gets. A write that waits for a busy sclang delays only that thread. `Sclang::stop` closes stdin through that thread, then waits 5 s and kills sclang, as before.
- A write that fails adds the line `ERROR: cannot write to the stdin of sclang: …` to the stream `err`.

`src-tauri/src/bridge.rs` serves the client:

- When a client opens the WebSocket of the RPC, the bridge sends it the newest 256 KiB of the ring. Then it sends each new chunk. So the page sees the banner and the compile of sclang, which come before it connects. `docs/bridge.md` gives the measure behind 256 KiB.
- Each chunk goes as the notification `stdio`, one JSON line, as `unreachable` goes: `{"jsonrpc":"2.0","method":"stdio","params":{"stream":"out","seq":12,"text":"-> 3\n"}}`. The chunks that the bridge sends at one time share binary messages of about 64 KB.
- `stream` is `"out"` or `"err"`, `seq` is the number of the chunk, and `text` holds its bytes as UTF-8. A byte that is not UTF-8 becomes U+FFFD.
- A client that falls behind the ring goes on from the oldest chunk of the ring. The gap in `seq` shows what it missed.
- A binary message of the client that starts with the OSC address `/stdio/send` and the type `,b` does not go to UDP. The bridge gives its blob to the writer of stdin. Every other message goes to UDP, as before.
- The bridge logs and drops a `/stdio/send` whose blob size does not match the message.
- The bridge still reads no JSON. It writes the notification `stdio`, and compares the first 16 bytes of each message of the client.

### The page

- `Bridge` in `packages/sclang-rpc/src/connection.ts` gets `stdio`, and `Connection` gets `on(method, listener)`. The connection adds the listener to the client of each WebSocket that it opens. The notification `stdio` comes from the bridge. So it also arrives while sclang does not answer hello, as after a failed compile.
- `SclangClient` gets `sendStdin(text)`, which sends `/stdio/send ,b` with the text as UTF-8. `encodeStdin` in `codec.ts` writes the message, next to `encodeRequest`.
- `src/output.ts` appends the `text` of each notification `stdio`, unless its `seq` is not above the last one that it showed. So the ring that a new WebSocket brings again shows only once. The notifications of one animation frame make one update of the panel.
- With `stdio`, `evaluate` calls `sendStdin` with the code and `\f`, and appends nothing itself: sclang posts the result or the error. Without `stdio`, it uses `eval`, as before.
- With `stdio`, Cmd+. writes `thisProcess.stop` and an escape to stdin, as SC IDE does. So it runs after the code that waits in stdin. The `main` of the plugins keeps `eval`.

### The contract of the bridges

- Only the Rust bridge has stdio. The Node bridge does not change. A page on it gets no `stdio`, so it never sends `/stdio/send`.
- `protocol.ts` gets the notification `stdio`, which comes from the bridge, as `unreachable` does.

### What changes for the user

- The panel shows what sclang posts: the banner, the posts of the code, its errors and its warnings, as the post window of SC IDE does. The output arrives while sclang runs.
- The code of the editor runs in `interpretPrintCmdLine`, so it behaves as in SC IDE. `History` records the code, `evalResult` goes out, an environment that the code pushes stays pushed, and `thisThread.clock` is `SystemClock`.
- The errors of a class library that does not compile reach the panel, and the status bar shows that sclang is gone.
- `OSCFunc.trace(true)` works: its lines go to the panel, and nothing loops.
- A reload of the window shows the newest output again.

## Risks

- The contract of the Rust bridge grows: it compares the start of each message of the page, and it writes a second notification of its own.
- The panel shows text: a byte of the output that is not UTF-8 shows as U+FFFD.
- `/stdio/send` gives the stdin of sclang to any web page that reaches the WebSocket. `eval` already gives that page the same power (`docs/bridge.md`), so the exposure does not grow. The token waits, as the user decided.
- The notification `stdio` and an answer of the RPC travel on two paths, so they can arrive in either order. The panel uses only `stdio`.

## Workflow

- Branch `feat/stdio`, from `main`. Implement every step on Opus 5.5 at max effort, with no subagent but the reviewer.
- Each step ends with its checks and one commit. If a check fails in a way that this plan does not foresee, stop and ask.
- Before each compile or build, read `ps` and `memory_pressure -Q`. Time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, read which processes listen on 1420, 1430, 3001, 57131, 57132 and UDP 57120. If a process that this session did not start holds one, stop and ask.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`, which `TODO.md` describes. "The smoke test passes" means every other check.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch. Fix what it finds, then push the branch and open the PR. The user merges it.
- At the end, remove the JS and TS build outputs. If `packages/sclang-rpc-bridge/dist` is gone, do not run `npm install`: it drops the bin link of the CLI. The next `npm run build:packages` writes `dist/cli.js` again, and the link works again.

## Steps

### Step 0: the plan

Commit this plan in the branch.

### Step 1: the Rust side

- `src-tauri/src/stdio.rs`: the readers, the ring and the writer, by the rules above.
- `src-tauri/src/sclang.rs`: `start` takes whether to give sclang sockets for its output. stdin always goes to the writer. `stop` closes it through the writer.
- `src-tauri/src/bridge.rs`: the ring and the new chunks to each client, and `/stdio/send` to the writer.
- `src-tauri/src/config.rs`: `stdio.enabled`, its default, its write-back and its check.
- `src-tauri/src/lib.rs`: the readers, the error line of stdin, and `stdio: true` in `window.__SCLANG_RPC__`.
- Tests:
  - the chunks of both streams come with rising numbers, and the ring keeps the last 1 MiB.
  - `recent` gives the newest chunks up to a size.
  - sclang outlives the reader of its output, and its children keep the default SIGPIPE.
  - a write to stdin that fails reaches its callback.
  - a ring of 10,000 short chunks comes in fewer than 30 messages.
  - a cursor older than the ring starts at its oldest chunk.
  - a character of 2, 3 and 4 bytes across two writes of a fake sclang arrives whole.
  - a fake that writes 10 MB while nothing reads the ring still exits.
  - `stop` closes stdin through the writer, and the tests of `sclang.rs` still pass.
  - a client gets the ring, then the new chunks, and a new client gets the ring again.
  - `/stdio/send` reaches the writer and not UDP, a bad blob size goes nowhere, and a blocked writer delays no `/rpc`.
  - without stdio, `/stdio/send` goes to UDP.
  - the default, the write-back and the errors of `stdio`.
- `docs/app.md`: the key, the start and the output of sclang.

### Step 2: `sclang-rpc`

- `codec.ts`: `encodeStdin`. `client.ts`: `sendStdin`. `protocol.ts`: the notification `stdio`. `connection.ts`: `stdio` in `Bridge`, and `Connection.on`.
- Tests: the bytes of `encodeStdin`, `sendStdin`, and `Connection.on` across a new WebSocket.

### Step 3: the page and the driver

- `src/output.ts` and `src/connection.ts`, by the rules above, with a test of the check of `seq` and of the update per frame.
- `.claude/skills/run-sc-app/driver.mjs`: the flag `--stdio`. The fake bridge then has `stdio`, replays a ring of two notifications at each open, and answers each `/stdio/send` with notifications `stdio`. The checks of today run in both modes, and three more run with the flag: the ring shows, the code ends with a form feed, and the ring shows once after a reconnection. With the flag, the check of Cmd+. expects `thisProcess.stop` and an escape on stdin.

### Step 4: docs and the skill

- `docs/bridge.md`, `docs/rpc.md`, `docs/architecture.md`, `CLAUDE.md` and `.claude/skills/run-sc-app/SKILL.md`.

## Checks

- `cargo test`, `npm test`, `npm run test:sclang` and `npm run build` pass.
- The smoke test passes, with and without `--stdio`.
- The real app, through `app.sh start`:
  - the panel shows the banner of sclang after the start.
  - Cmd+Enter on `1 + 2` shows `-> 3`, and on `"a".postln` shows `a`, then `-> a`.
  - `nil.foo` shows `ERROR:` and its backtrace.
  - `5.do { |i| i.postln; 20000000.do { } }` shows its lines one by one, not all at the end.
  - `100000.do { |i| i.postln }` ends, and the window stays responsive.
  - after `thisProcess.recompile`, the panel shows the compile while it runs.
  - with `OSCFunc.trace(true)`, `NetAddr.localAddr.sendMsg('/x')` shows its trace once, with no loop.
  - a reload of the window shows the last output once.
  - after 150,000 short lines, a reload shows the newest output, and the status bar never shows that sclang is gone.
  - Cmd+. after two evaluations that wait in stdin runs after them.
  - with a sclang that exited, Cmd+Enter shows the error line of stdin.
  - `tauri-dev.log` still holds the output of sclang.
  - with `stdio.enabled` false, the editor uses `eval`.
  - `sclangPath` points to a script that runs sclang with `--include-path` of a folder with a broken class. The panel then shows the errors of the compile, and the status bar shows that sclang is gone.
