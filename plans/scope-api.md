# Plan: the scope of the example as an API of its main.scd

## Context

PR #39 put the scope into the RPC quark (`Scopes.sc`) and into `sclang-rpc` (`ScopePage`, `scope`, `unscope`, the joining of the pages). On 2026-12-08 the user asked for another shape:

- `scope` and `unscope` are API methods, and the scope engine lives in `plugins/example/main.scd`.
- The quark and `sclang-rpc` know nothing of a plugin.
- The responses are OSC messages `/rpc`: done in PR #40, merged.

The user took these decisions on 2026-12-08:

- A new branch from `main`, `feat/scope-api`, with a new PR. #39 closes as superseded.
- The tests of the scope engine with the real sclang live in the example, with a harness of their own.
- The widget does not wait for its API: before `main.scd` runs, `example.scope` answers -32601, and the widget shows that error.

Measured on 2026-12-08, besides the measurements of #39 that still hold:

- `main.scd` cannot define a class: `"Foo { value { ^1 } }".interpret` gives `ERROR: Class not defined.` So the engine is functions over an Event of state.
- `ServerTree.add(aFunction, server)` works: `AbstractServerAction.run` calls `doOnServerTree`, which a Function answers.
- scsynth boots with no inputs and no outputs. It posts the known error of `Volume`, then runs, with its private busses from index 0. So the tests evaluate `main.scd` without sound and without the microphone.

## Decisions

1. The quark gets two generic things. `RPC.sendMsg` sends an OSC message to the last client. `API.addReset(namespace, function)` keeps one function per namespace, and `hello` runs every one of them. `API.reset(namespace)` runs one now.
2. A new evaluation of `main.scd` first runs `API.reset(\example)`, so it closes the scopes of the evaluation before. Then it adds its methods and its reset function again, which replace the old ones.
3. `sclang-rpc` gets two generic things:
   - `call(method, params?, options?)` calls any method `<namespace>.<selector>` that `protocol.ts` does not list, and resolves with its JSON.
   - `onOsc(address, listener)` gives the arguments of the OSC messages of an address.
     `request` keeps its types. The service refuses a `call` in the namespace `rpc` with -32600, so `rpc.hello` cannot pass its checks. Its `onOsc` follows the connection like `on`.
4. The names of the example start with its id: the methods `example.scope` and `example.unscope`, the OSC address `/example/scope`, the SynthDefs `exampleScope<id>`.
5. The protocol stays 7, and `SDK_VERSION` stays 5: no release came after #40.

## Design

### The quark

- `RPC.sc`: `*sendMsg { |... args| client !? { client.sendMsg(*args) } }`.
- `API.sc`: a classvar `resets`, `*addReset { |namespace, function| }` and `*reset { |namespace| }`. Without a namespace, `reset` runs them all. An error of one goes to the post window, and the others run.
- `Objects.reset` calls `API.reset`, so `hello` and `RPC.stop` run the reset functions.

### `sclang-rpc`

- `client.ts`: `call`, which shares the machinery of `request`. `onOsc`: a datagram of another address than `/rpc` goes to the listeners of its address.
- `service.ts`: `call`, with the check of the namespace and the collection of the handles of its result, and `onOsc`, which moves to each new client.
- `index.ts`: the type `OscArgument`.

### The example

`main.scd` keeps the synth and the bus of the slider, and adds the scope engine, outside `s.waitForBoot` so that the methods exist at once. It is the code of `RPCScope` and `Scopes` of #39, written as closures:

- Each scope is an Event of state: bus, `bufsize`, `cycle`, specs, Buffer, synth, generation, pending page. Functions in one closure act on it: `run`, `stop`, `quit`, `change`, `settings`, the reply and the parts. The code calls them with `value`, so no method of Event or Object hides them.
- `ServerTree` and `ServerQuit` get two functions of the scope, which `quit` removes again.
- The SynthDef, the one-shot page with `Phasor` and `BufWr`, the `SendReply`, the parts of 1633 samples, the 50 ms between triggers and the watchdog of 1 s stay as in #39. They passed its tests.
- `API.addAll(\example, (scope: ..., unscope: ...))`, with the parameters, defaults and errors of #39's `rpc_scope` and `rpc_unscope`. Each part goes out with `RPC.sendMsg('/example/scope', id, page, numChannels, frames, offset, *samples)`.
- `API.addReset(\example, ...)` quits every scope of this evaluation.

The page side:

- `src/scope.ts`: the type `ScopeInfo` and its check on the JSON of `call`, the reading of a part from the OSC arguments, and `ScopePages`. That class joins the parts into whole pages, and drops a page that a newer one overtakes. It is the code that left the client of #39.
- `src/stethoscope.ts`, `src/Scope.tsx` and `src/Scope.module.css` come from #39. The widget uses `call("example.scope")`, `call("example.unscope")` and `onOsc("/example/scope")`. An answer that is not a `ScopeInfo` shows as an error in its note, so the fake sclang of run-sc-app, which answers null, leaves no console error.
- `plugin.config.ts` adds the widget `example.scope`, and `src/App.tsx` shows it on the page alone.

### The tests

- `packages/sclang-rpc/test/sclang/api.test.ts`, with the real sclang and no server:
  - a method that `API.add` adds at runtime answers `call`;
  - `hello` runs the reset function of each namespace, and a second `addReset` replaces the first;
  - an error in a reset function still lets `hello` answer;
  - `RPC.sendMsg` reaches `onOsc`.
- Unit tests of `sclang-rpc`:
  - `onOsc` gets the arguments of its address, and never `/rpc`;
  - `call` sends an `ApiCall`;
  - the service refuses `rpc.hello`, and moves `onOsc` to the new client;
  - `client.typecheck.ts` checks the types of `call` and `onOsc`.
- Unit tests of the example: `stethoscope.test.ts` from #39, and `scope.test.ts` for `ScopeInfo`, the parts and `ScopePages`.
- `plugins/example/test/harness.ts`: about 80 lines on `sclang-rpc/node`. It starts `sclang -i rpc` on a free port, waits for `hello`, and sets `Server.default` on a free port with no inputs and no outputs. Then it evaluates the text of `main.scd`, and waits for its synth. At the end it quits the server, kills it after 5 s if it still runs, and sends `0.exit`.
- `plugins/example/test/scope.test.ts`: the tests of #39 through `call` and `onOsc`, on private busses after the busses 0 and 1 of the example synth:
  - pages of consecutive samples, with two channels interleaved;
  - the defaults of `Server:scope` and the specs of the window;
  - a change by id, `unscope`, and `hello`;
  - Cmd+. and `ServerTree`, at most 21 pages a second, `rate: "control"`, and a remote server.
  - A new one: a second evaluation of `main.scd` closes the scopes of the first.
- Scripts: `test:sclang` in the example runs `node --test "test/**/*.test.ts"`. The root `npm run test:sclang` runs the one of `sclang-rpc`, then `npm run build:packages`, because the example takes `sclang-rpc` from `dist`, then the one of the example.

### The docs

- `docs/rpc.md`:
  - the API registry: methods that a main adds at runtime, the reset functions, `RPC.sendMsg`;
  - `hello` runs the reset functions;
  - a section on the OSC messages of the plugins.
- `docs/plugins.md`:
  - "sclang from a plugin" gets `call` and `onOsc`, and the rule that the namespace, the addresses and the names start with the id;
  - the scope of the example, from #39, with its engine in `main.scd` and the shortcuts that it lacks.
- `docs/architecture.md` and `docs/development.md`: the scope next to the slider.
- `CLAUDE.md`: the example's `main.scd` holds the scope engine and its API, and `npm run test:sclang` also runs the tests of the example.
- `.claude/skills/run-sc-app/SKILL.md`: the counts of the tests, the text of the scope in the flows, and the check of its canvas by rows.

## Steps

Before each build or test run, check `ps` and `memory_pressure -Q`, and time the run with `/usr/bin/time -l`, as `CLAUDE.md` asks.

1. `git fetch`, then make the branch `feat/scope-api` from `origin/main`, and copy this plan to `plans/scope-api.md`.
2. The quark, with `api.test.ts`.
3. `sclang-rpc`, with its unit tests.
4. The example: `main.scd`, `src/scope.ts`, the files of #39 through `git checkout feat/scope-widget -- <path>`, then the widget changes.
5. The example's harness, its sclang tests, and the scripts.
6. The docs.
7. The checks below. Then the PR, and the closing of #39 with a link to it.

## Verification

- `npm test`, `npm run build` and `cargo test` pass.
- `npm run test:sclang` passes: the tests of `sclang-rpc` with the check of the recorded messages, then the tests of the example. No scsynth of the tests stays.
- run-sc-app smoke with the fake WebSocket and the example: 20 of 21, as on `main`. The scope shows its error in its note, and the page logs no error.
- run-sc-app in the page of the app with the real sclang:
  - the canvas shows the sine of `main.scd` in 21 rows, and a private bus in 1 row;
  - 2 channels give 2 bands;
  - after `thisProcess.stop` on the stdin of sclang, the line goes flat, and a new `main.scd` brings the sine back.
- The cost: the CPU of sclang for 10 s with one scope at the defaults and 10 s without, against the 0.1 % and 1.1 % of #39.

## Done

Measured on 2026-12-08, on this branch:

- `npm test` passes 103 tests: 40 of `sclang-rpc`, 34 of `sclang-rpc-bridge`, 20 of the app and 9 of the example. `npm run test:sclang` passes 44 tests of `sclang-rpc`, with the type check of the recorded messages. Then it passes 12 tests of the example, which take 41 s alone. `npm run build` and `cargo test` pass.
- run-sc-app smoke with the fake WebSocket and the example passes 20 checks of 21, as on `main`. The scope shows `cannot scope: the answer null is not a scope`, and the page logs no error.
- run-sc-app in the page of the app with the real sclang:
  - The sine of `main.scd` takes 21 rows of the canvas, a private bus takes 1 row, and 2 channels give 2 bands.
  - After `thisProcess.stop` on the stdin of sclang, the line goes flat, and a new `main.scd` brings the sine back.
- One scope at the defaults sends 19.7 pages a second, of 2 channels of 1024 frames. It takes sclang from 0.1 % to 1.3 % of a CPU, and scsynth from 0.6 % to 1.0 %.

What changed against the text above:

- Decision 2 changed. The scopes live in `Library.at(\example, \scopes)`, and a new evaluation of `main.scd` keeps them, with the code of their own evaluation. Closing them left an open widget with the id of a closed scope: its canvas froze, and its controls answered -32002. That also broke the check of the new `main.scd` above. `hello` still closes them all, through the reset function.
- The page side is `src/scopeApi.ts`, not `src/scope.ts`. macOS resolves file names without case, so `./Scope` in `App.tsx` can take `scope.ts`.
- After `key Escape` in the driver of run-sc-app, headless Chrome marks the page `hidden` and runs no animation frames, so a canvas keeps its last frame. The flows send their code on the stdin of sclang instead. The skill records it. The driver also refuses a key name that it does not know: `key Meta+.` had sent the code of Delete, where Cmd+. is `key Meta+Period`.

The final review of the branch found these problems, and the branch fixes them:

- Each scope left its SynthDef `exampleScope<id>` on scsynth, which holds 1024 SynthDefs by default. 10 scopes took the count from 107 to 117. The SynthDef now takes the number of its Buffer, as a `BusScopeSynth` takes the number of its `ScopeBuffer`. A test checks the count.
- A page longer than 1 s never came, because the watchdog of 1 s started the next page first. The watchdog now waits until 1 s after the end of the page. A test scopes a page of 96,000 frames.
- A failed `Example.start()` left sclang running, so `npm run test:sclang` never ended. Now it kills sclang and closes its client.
- An empty box of the widget sent 0. A box that sclang clamped to the value it already had kept the typed text. Now a box shows its value, except while the user types and until the answer of what it sent.
- The docs now list where `example.scope` differs from `Server:scope`, and the SynthDef `scAppExample` that the example keeps. A line of `docs/rpc.md` rendered inside a bullet.

One finding stays. When a request arrives, the quark finds its method, and it runs the method later on AppClock. So a widget can call `example.scope` while the evaluation of its main still waits on AppClock, and the widget shows -32601. This is the case of the decision that the widget does not wait for its API.
