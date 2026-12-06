# Plan: the language server over a TCP connection of its own, and the question of OSC

## Context

On 2026-12-06 the user proposed three changes:

1. If the LanguageServer quark is installed, the language server of the app talks to the bridge over a TCP connection of its own. The limit of 64 KB goes.
2. The RPC drops JSON for plain OSC, which osc-js encodes on the client. The service of `sclang-rpc` gets one method for each procedure. The user expects a faster RPC.
3. The quark joins the LanguageServer quark with less code of its own.

Later that day, the user added a requirement: meters and scopes, which need streams of numbers at a high rate. The user also asked for a comparison of osc-js with osc.js.

Part A takes points 1 and 3. Part B takes the methods of point 2. The measurements below do not support the move of the whole RPC to OSC: part C gives the reasons, and part D gives a cheaper way to a faster RPC. Part E gives the streams of numbers an OSC path of their own. The user decides between C and D, and picks the codec of part E.

## Measurements

All of them come from 2026-12-06, with sclang 3.14.1 on macOS, in scripts outside the repository. sclang ran as the app starts it, with `-i rpc -u <port>`.

### TCP in sclang

- sclang cannot listen on TCP. `NetAddr.connect` dials a server, and the connection then carries data both ways.
- Into sclang: an OSC message of 200,000 bytes arrived whole, and an `OSCdef` received it.
- Out of sclang: `sendMsg` writes an OSC packet after its length in 4 bytes. `sendRaw` writes the bytes alone.
- sclang does not see a drop:
  - After a close by the server, `isConnected` stays `true`, the handler of `connect` never runs, and a send raises no error.
  - After a reset, the same holds, and each send posts `ERROR: Error in netAddrSend: Broken pipe`.
- sclang exits 0.02 s after its stdin closes.

### OSC types

| Value | What `sendMsg` of sclang writes | What sclang makes of a tag that it receives |
| --- | --- | --- |
| integer | `i` | `i`: Integer |
| float | `f`, so 0.1 becomes 0.10000000149011612 | `f` and `d`: Float |
| string or symbol | `s` | `s`: Symbol |
| true, false, nil | `i` 1, `i` 0, `i` 0 | `T`, `F`, `N`: true, false, nil |
| array | `b`: a blob that holds an OSC message | `[` and `]`: two Chars around the items |
| event | no argument at all | |
| blob | `b` | `b`: Int8Array |
| int64 | | `h`: the Char `$h`, then wrong values |

- With `NetAddr.useDoubles = true`, sclang writes floats as `d`. The flag is a class variable, so it holds for every `NetAddr`, scsynth included.
- sclang keeps each Symbol until it exits. So a code string for `eval` that arrives as `s` stays in memory for good.
- osc-js 2.4.1 is under MIT, came out on 2024-04-21, and depends on `ws`. It reads and writes `i h t f d s b T F N I`, and has no `[` and `]`. It writes a JavaScript number with a fraction as `f`, unless the code names the type.

### Costs in sclang, per call

| Work | Time |
| --- | --- |
| `RPC.toJSON` of an inspect with 100 children, 8,898 bytes | 2.4 ms |
| `sendMsg` of the same data, as 400 OSC arguments | 0.008 ms |
| `parseJSON` of the same 8,898 bytes | 0.42 ms |
| `RPC.toJSON` of the `Info` of `hello`, 338 bytes | 0.12 ms |
| `RPC.quote` of 60,000 characters | 9.4 ms |
| `escapeChar` of `\` and of `"` on 60,000 characters | 0.07 ms |

Round trips over UDP on 127.0.0.1, 200 of each, as medians:

| Message | Round trip |
| --- | --- |
| an OSC ping, which an `OSCdef` answers | 0.059 ms |
| the RPC `hello` | 0.228 ms |
| the RPC `eval` of `1 + 2` | 0.129 ms |

### OSC codecs in JavaScript

| | osc-js 2.4.1 | osc.js 2.4.5, the npm package `osc` |
| --- | --- | --- |
| Release | 2024-04-21 | 2024-08-20 |
| License | MIT | MIT or GPL-2.0 |
| Dependencies | `ws` ^8.16, which the copy of the repository satisfies | `long`, `slip`, `wolfy87-eventemitter`, `ws` pinned at 8.18.0, and `serialport` 12, a native module, as optional |
| Entry and types | one UMD file, with its own `.d.ts` | `main` loads the Node transports. No `exports`, no `module`, no types |
| Size, minified | 27.5 KB | 14.6 KB for the codec, 41 KB for the build for browsers |
| Tags | `i h t f d s b T F N I` | the same, plus `S c r m` and arrays |
| Type of a JavaScript number | `i` without a fraction, else `f` | always `f`, ids included |

Time per message in Node 24, best of 5 runs. A meter is an id and 16 floats, 96 bytes. A scope is an id and 1,024 floats, 5,136 bytes.

| Decoder | Meter | Scope |
| --- | --- | --- |
| osc-js | 1.64 µs | 69.9 µs |
| osc.js | 0.71 µs | 30.7 µs |
| a general decoder of 30 lines, values in an array | 0.21 µs | 3.9 µs |
| the same, with the floats in a `Float32Array` | 0.08 µs | 1.2 µs |

- Each decoder read the bytes of each encoder, with no difference.
- The OSC of sclang uses neither arrays nor int64, so the extra tags of osc.js do not help.
- sclang writes the frames of a stream in C++, with `sendMsg`. So the work of a stream falls on the decoder of the page.

### The language server today

- The quark sends each message of the LanguageServer quark as an `lsp` notification. `RPC.quote` escapes the text one character at a time, so a completion of 67,473 bytes costs about 10 ms in sclang. Then `LSPSocket` cuts it in parts of 30,000 bytes.
- The LanguageServer quark writes with `socket.sendRaw`, in packets of at most 6,000 bytes. It reads from a raw UDP port, through `prOnReceived`.
- Its `shutdown` runs `ShutDown.run` and `Server.quitAll`, then exits sclang after 2 s. Its `exit` exits sclang after 1 s. Today `LspSession` answers both messages itself.

## Analysis

### Part A: the language server over TCP

The gains:

- The limit of 64 KB goes for the language server.
- The 10 ms of escaping for a message of 60 KB goes, and so do the parts of 30,000 bytes.
- `LSPSocket`, `lsp.message` and the notification `lsp` go. The LanguageServer quark writes its own stream on a real socket.

The user decided on 2026-12-06:

- Only the Rust bridge of the app gets the channel. The development of a plugin uses SC IDE, which has its own language server.
- An object `lsp` in the configuration of the app sets the channel, with the keys `enabled` and `port`. The app gives the port to sclang through `SCLANG_LSP_PORT`.
- No token for now.

`plans/lsp-tcp-part-a.md` holds the design of part A, with the answer to each measured constraint, and its steps.

### Part B: one method for each procedure

- The service gets `eval`, `inspect`, `subscribe` and the other procedures as methods, with the types of `protocol.ts`. One `Proxy` builds them.
- A procedure with a namespace, such as `document.setCurrent`, becomes the method `document.setCurrent`.
- `request` stays, for the APIs of other quarks, which `protocol.ts` does not know.
- The contract with the plugins changes, so `SDK_VERSION` becomes 6. Part A took 5, for `LspSession`.
- The wire does not change.

### Part C: the RPC in OSC

The measured gain:

- A small call saves about 0.1 ms. The RPC takes 0.13 to 0.23 ms, and a bare OSC ping takes 0.06 ms.
- A large inspect saves about 2.4 ms in sclang.
- Neither shows in the editor.

The cost, by mechanism:

- On the way out of sclang, OSC loses types. Booleans and nil leave as integers, an event leaves nothing, an array leaves as a nested message, and a float loses digits.
- On the way in, a string becomes a Symbol, which stays until sclang exits. So every string, such as the code of `eval`, has to travel as a blob.
- osc-js cannot read arrays.
- So each of the 20 procedures needs a codec of its own, on both sides. That touches these parts:
  - `protocol.ts`, the client and the service.
  - The `rpc_` methods of the quark.
  - The fake sclang of the driver of run-sc-app.
  - The recorder of `test:sclang`, which checks the types of the messages.
  - The notification `unreachable` of both bridges.
  - `docs/rpc.md`.
- The APIs of other quarks have no schema. They keep JSON, so the RPC ends up with two encodings.

OSC pays off for a stream of numbers at a high rate, such as meters, scopes, or a plugin that follows many values. The user needs meters and scopes, so part E gives such streams an OSC path of their own.

### Part D: faster JSON in sclang

Most of the cost of `toJSON` comes from `quote`, which loops in sclang over each character.

- `escapeChar` escapes `\` and `"` in a primitive: 0.07 ms instead of 9.4 ms on 60,000 characters.
- A string with a control character, such as a newline, still needs `\n` or `\u00XX` in JSON. The step measures the ways to write them.
- Part D cuts most of the cost of `toJSON` for every response, keeps one encoding, and touches one method of the quark.

### Part E: an OSC path for streams of numbers

- A frame of a stream is one OSC message from sclang: the id of the stream, then its floats. `sendMsg` writes it in C++, and float32 is the format of the samples anyway.
- The frames travel on the RPC path that exists. The bridges pass bytes, so they do not change. The client tells an OSC packet, whose first byte is `/`, from a line of JSON.
- A datagram holds up to 16,000 floats, so a scope of 4,096 points fits in one frame.
- The control of a stream, such as its start and its rate, stays in JSON, through the RPC.
- The data of meters and scopes comes from scsynth. The step E0 measures two sources: SendReply through sclang, and a path from the page straight to scsynth. That path needs a login on scsynth, and the default of `maxLogins` is 1.

### The codec of part E

Between the two libraries, I advise osc-js:

- It is under MIT alone, its one dependency matches the copy of `ws` that the repository has, and it ships its types.
- osc.js decodes twice as fast. But it brings a second copy of `ws`, three more packages, an optional native module, a dual license, and no types.

Rather than either library, I advise a codec of our own in `sclang-rpc`:

- On a scope, a general decoder of 30 lines runs 8 times faster than osc.js, and 18 times faster than osc-js. A path that reads the floats into a `Float32Array` gains 3 times more, with no number to collect for each value.
- A `Float32Array` goes straight to a canvas or to WebGL.
- It covers the OSC of sclang and nothing more: `i f d s b T F N`, and nested messages in blobs.
- It needs no dependency, and `codec.ts` already writes OSC. OSC 1.0 is small, and has not changed since 2002.
- Its tests check it against the bytes that sclang writes.

## Decisions for the user

1. **The channel of the language server:** decided. The Rust bridge alone, with the object `lsp` in the configuration, and no token.
2. **OSC:** part D for the JSON, and part E for the streams, which I advise. Or part C, the whole RPC in OSC, in place of part D.
3. **The contract:** part A raised `SDK_VERSION` to 5, for `LspSession`. Part B raises it to 6.
4. **The codec of part E:** our own, which I advise, or osc-js.

## Workflow

- One branch and one PR per part, each from `main` after the merge of the part before: A, then B, then D or C, then E. I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- Before each compile or build, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, I read which processes listen on 1420, 1430, 3001, 57131, 57132 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`, which `TODO.md` describes. "The smoke test passes" means every other check.
- Before each PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Each PR merges with `gh pr merge --merge`.
- At the end of each part, I remove the JS and TS build outputs.

## Part A: the language server over TCP, branch `feat/lsp-tcp`

`plans/lsp-tcp-part-a.md` holds the detailed plan of part A, for another session.

## Part B: one method for each procedure, branch `feat/service-methods`

- `service.ts`: a `Proxy` gives one method for each procedure of `protocol.ts`, with its types. `request` stays.
- `SDK_VERSION` becomes 6.
- The page and the example plugin call the methods.
- `docs/plugins.md` describes the methods.
- Checks: `npm test`, `npm run build`, the smoke test, and the flows of the example plugin.

## Part D: faster JSON in sclang, branch `perf/rpc-json`

- D1: `RPC.quote` escapes `\` and `"` with `escapeChar`. For a string with a control character, the step measures the ways to write it, and keeps the fastest.
- D2: the measurements of this plan again, with the new `quote`, in the PR.
- Checks: `npm run test:sclang`, whose check of types covers every JSON that the quark writes, and `npm test`.

## Part E: an OSC path for streams of numbers, branch `feat/osc-streams`

Part E needs a detailed plan of its own after parts A, B and D. Its outline:

- E0: a measurement at 60 frames per second, with 8 meters and a scope of 1,024 points, for 60 s. It compares SendReply through sclang with a path straight to scsynth, by loss and by the CPU of sclang and of the page.
- E1: the codec, in `packages/sclang-rpc/src/osc.ts`: typed arguments out, and a general decoder in, with the path into a `Float32Array`. Its tests use bytes that sclang wrote.
- E2: the quark: the RPC methods that start and stop a stream, and the frames of the stream through `sendMsg`.
- E3: the client and the service: a listener of a stream, which gets each frame as a `Float32Array`.
- E4: `docs/rpc.md` gets the frames of a stream.
- Checks: the measurement of E0 again through the new path, with no lost frame. Then a test page with the meters and the scope.

## Part C, if the user picks it: the RPC in OSC

Part C needs a plan of its own after the decision. Its rules come from the measurements:

- A request is `/rpc/<procedure>` with an integer id, then the arguments of the procedure in order. Strings travel as blobs.
- A result is `/rpc/result` with the id. An error is `/rpc/error` with the id, the code and the message.
- Booleans and nil travel with a tag of their own. Arrays and objects travel as nested messages in blobs.
- Floats leave sclang as `d`, with `NetAddr.useDoubles` set only around the sends of the quark.
- The APIs of other quarks keep JSON in a blob.

## Verification

- Part A, in tests: both bridges, the session, `test:sclang`, and a completion over 64 KB.
- Part A, in use: the hover and the completion in the flows, and the real app.
- Part B: the types of the methods, through `npm run check`, and the flows of the example plugin.
- Part D: `test:sclang`, and the measurements before and after.
- Part E: the measurement of E0 through the new path, with no lost frame.
