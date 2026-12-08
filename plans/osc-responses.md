# Plan: the responses of the RPC as OSC messages /rpc

## Context

On 2026-12-08, after the review of PR #39, the user asked that sclang send its responses as OSC messages with the address `/rpc`. Then the client speaks only OSC with sclang. This branch, `refactor/osc-responses`, starts from `main` and holds that change alone. The rework of the scope comes after it, on `feat/scope-widget`: the API in `main.scd`, and a `sclang-rpc` that knows nothing of the plugins.

Today a request is the OSC message `/rpc ,b` with the JSON, in one datagram. A response or a notification is one line of JSON in one datagram, from `RPC.send` with `sendRaw`. The client splits each datagram into lines with `LineDecoder`. The bridges forward the datagrams as they are, but each one builds the notification `unreachable` as a line of JSON:

- the Rust bridge in `Shared::unreachable` of `src-tauri/src/bridge.rs`;
- the Node bridge through `udpTransport` of `packages/sclang-rpc/src/node.ts`, with `unreachableLine` of `codec.ts`.

Measured on 2026-12-08, with the sclang of `/Applications/SuperCollider.app`:

- `NetAddr:sendMsg('/rpc', aString)` sends the OSC message `/rpc ,s` with the string. A string of 65,491 bytes gives a datagram of 65,504 bytes. 65,492 bytes fail with `send_to: Message too long`, as an error in sclang. So the quark keeps a check of the size.
- A JSON of `RPC.toJSON` with UTF-8 and escapes, `{"text":"città 😀 \"q\" \\"}`, arrives whole.
- sclang turns an OSC string that it receives into a Symbol, and a Symbol stays for the life of sclang. So the requests stay blobs.
- A sclang that receives a datagram that is not OSC, such as a line of JSON, ends with `Bad OSC message size`. With OSC responses, a sclang can be the client of another sclang.

## Decisions

1. sclang sends each response and each notification as `/rpc ,s` with the JSON, one per datagram. The requests stay `/rpc ,b`.
2. The client reads each datagram as one OSC message, and gives the string of `/rpc` to JSON-RPC. It ignores every other datagram: another address, a bundle, a line of JSON. Taken by the user: with an older quark, `hello` gets no answer, and the status bar shows `sclang is not connected`.
3. The bridges keep forwarding the datagrams as they are. Both build `unreachable` as `/rpc ,s` too.
4. The decoder of the client reads the types that sclang sends: `i`, `f`, `s` and `b`. This branch uses only `/rpc`. The next branch gives the other addresses to the plugins.
5. The protocol goes from 6 to 7. `SDK_VERSION` goes from 4 to 5, because `LineDecoder` leaves the exports of the shared module `sclang-rpc`. Phase 4 of the roadmap then takes 6. The scope on top of this branch keeps 5, as `plans/plugin-components.md` kept 3: no release comes between.

## Changes

### The quark

`quarks/RPC/classes/RPC.sc`:

- `*send` writes `to.sendMsg('/rpc', json)`, without the newline.
- Its check of the size compares the JSON with 65,491 bytes, the most that `/rpc ,s` holds in a datagram of 65,507 bytes. Over it, as today: a notification posts a warning and goes nowhere, and a response becomes the error -32004.
- `protocol = 7`, and the comment of the class.
- `LSP.sc` stays: its parts of 30,000 bytes still fit.

### The client

In `packages/sclang-rpc/src`:

- `codec.ts`: `decodeOsc(bytes)` gives `{ address, args }`, with numbers for `i` and `f`, strings for `s` and bytes for `b`. A bundle, a string without its NUL, an unknown type or a short datagram give undefined. `rpcMessage(json)` builds `/rpc ,s`. `unreachableMessage(message)` replaces `unreachableLine`. `LineDecoder` goes.
- `client.ts`: `onData` decodes each datagram, and gives the string of a `/rpc` message to `receive`. The field `decoder` goes.
- `node.ts`: `udpTransport` sends `unreachableMessage`.
- `transport.ts`: the comment of `Transport` names OSC messages.
- `index.ts`: `LineDecoder` leaves the exports.
- `protocol.ts`: protocol 7, in its comment and in `Info`.

### The bridges

- `src-tauri/src/bridge.rs`: `Shared::unreachable` sends `rpc_message(&line.to_string())`, a small function that pads each part to 4 bytes. No new crate.
- The Node bridge takes `unreachable` from `udpTransport`, so its code stays.

### The tests

- `packages/sclang-rpc/test/unit/fakes.ts`: `line(message)` becomes `reply(message)`, the OSC message `/rpc ,s`, and `oscMessage(address, tags, args)` builds any other message. `client.test.ts`, `lsp.test.ts` and `service.test.ts` use `reply`.
- `codec.test.ts`: `decodeOsc` reads `i`, `f`, `s` and `b`, with their padding and with UTF-8. A bundle, a line of JSON and a cut message give undefined. The test of `LineDecoder` goes.
- `client.test.ts`: a line of JSON, a bundle and another address reach no listener and no stray. A response after them still reaches its caller.
- `node.test.ts`, and `test/bridge/bridge.test.ts` of `sclang-rpc-bridge`: `unreachable` arrives as `/rpc ,s`.
- `test/bridge/connection.test.ts` of `sclang-rpc-bridge`: its fake sclang answers with `reply`.
- The Rust test of `unreachable` reads the string of the OSC message, then its JSON.
- Protocol 7 in `client.typecheck.ts`, `rpc.test.ts`, `ide.test.ts`, `lsp.test.ts`, `connection.test.ts`, and the fake WebSocket of `.claude/skills/run-sc-app/driver.mjs`, which also answers with `/rpc ,s`.
- The other sclang tests read sclang through `SclangClient`, so they stay. The limit test in `objects.test.ts` keeps its sizes: a page of 500 children fits, and 3000 children give -32004.

### The docs

- `docs/rpc.md`, `docs/bridge.md` and `quarks/RPC/README.md`: a response or a notification is `/rpc ,s`. They say why the requests stay blobs, and the limit of 65,491 bytes of JSON.
- `CLAUDE.md`: the research document sends lines of JSON. Since protocol 7, the responses are `/rpc` messages.
- `plans/roadmap.md`: phase 4 takes `SDK_VERSION` 6.
- `.claude/skills/run-sc-app/SKILL.md`: the counts of the tests, if they change.

## Steps

Before each build or test run, check `ps` and `memory_pressure -Q`, and time the run with `/usr/bin/time -l`, as `CLAUDE.md` asks. First stop the example of the last session, which holds 57120, 57131 and 3001.

1. Make the branch `refactor/osc-responses` from `main`, and copy this plan to `plans/osc-responses.md`.
2. The quark.
3. The client, with its unit tests.
4. The bridges, with their tests.
5. Protocol 7 and `SDK_VERSION` 5 in the other places.
6. The docs.
7. The checks below, then a PR.

## Verification

- `npm test`, `npm run build` and `cargo test` pass.
- `npm run test:sclang` passes, with the type check of the recorded messages. Its LSP tests carry messages larger than a datagram, in parts, over OSC.
- run-sc-app smoke with the fake WebSocket passes, but for `status bar shows a gone sclang`, which fails on `main` too.
- run-sc-app against the real sclang: the status shows `sclang 3.14.1 · UDP 57120`, Cmd+Enter prints its result, and the language server answers a hover.

## Done

Measured on 2026-12-08, on this branch:

- `npm test` passes 92 tests: 36 of `sclang-rpc`, 34 of `sclang-rpc-bridge`, 20 of the app and 2 of the example. `npm run test:sclang` passes 40 tests in 10 s, with the type check of the recorded messages. `npm run build` and `cargo test` pass.
- run-sc-app smoke with the fake WebSocket passes 20 checks of 21, as on `main`.
- run-sc-app against the real sclang: the status shows `sclang 3.14.1 · UDP 57120`, Cmd+Enter on `1 + 2` prints `-> 3`, and a hover on `SinOsc` shows `SinOsc : PureUGen`.

What changed against the text above:

- The quark takes a `/rpc` message as a request only when it holds a blob. Requests and responses now share the address `/rpc`, so a quark that read the string of a response as a request would answer it, and two quarks would answer each other without end. `rpc.test.ts` sends `/rpc ,s` to sclang, and nothing comes back.
