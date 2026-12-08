# Plan: a scope widget in the example plugin

## Context

On 2026-12-08 the user asked for a new kind of widget in `plugins/example`: an oscilloscope of the output busses. Later, the index and the number of channels become parameters. The RPC and the example behave like base SuperCollider, with its names and signatures. So the widget copies `Server:scope` and its `Stethoscope` window. The user chose the full control row of that window for the first version, and the RPC quark for the sclang side.

Measured on 2026-12-08, with the sclang of `/Applications/SuperCollider.app`:

- `Stethoscope` runs `BusScopeSynth`. Its `ScopeOut2` writes pages of `cycle` frames into the shared memory of scsynth, and the Qt `ScopeView` reads them there. sclang has primitives only for the control buses of that memory (`ServerShmInterface`). The page has no access to it. So the samples take another path: a Buffer, which sclang reads with `/b_getn`.
- `RPC.toJSON` of 2 × 1,024 floats takes 1.32 ms and gives 35,902 bytes. 8,192 floats take 5.17 ms and about 140 KB, over the 65,507 bytes of a datagram. `sendMsg` of an OSC message with 1,633 floats takes 0.01 ms, and 20 of 20 such datagrams arrived. So the samples travel as OSC, not as JSON.
- `/b_getn` answers at most 1,633 floats, the limit of `Buffer:getToFloatArray`. That OSC message holds about 8 KB, under the 9,216 bytes of a datagram with the default buffers of macOS.
- A `ScopeView` refreshes every 50 ms (`updateInterval`). Its defaults are style 0 (Tracks), `fill` true, `xZoom` 1 and `yZoom` 1.
- Both bridges send each datagram of sclang to the page as one binary message, without reading it. But the `LineDecoder` of the client keeps an OSC datagram in its `rest`, because it holds no newline. The next JSON line then fails to parse, and its response is lost.

A page, in this plan, is the `cycle` frames of one capture: what the canvas draws at once.

## Decisions

1. The RPC gets two methods. `scope` is `Server:scope`, with its parameters and defaults. With the id of a scope, it changes that scope like the controls of its window. `unscope` closes the scope, like `Stethoscope:quit`. Like `unsubscribe`, that name is the RPC's own.
2. A page travels in OSC messages `/scope`, one for each answer of `/b_getn`. The client tells an OSC message from a JSON line by the first byte of the datagram: `/` or `{`. The bridges do not change.
3. The client joins the parts of a page, and calls the listeners of `on("scope")` with the whole page. `onNotification` keeps only the JSON notifications, so the sclang tests still record only JSON.
4. A page never mixes two moments. The synth records one page for each trigger, and sclang sends the next trigger after the last part of the page, at least 50 ms after the last trigger. A read of a ring buffer shows a seam at the write head.
5. `scope` refuses a remote server with the error of `Stethoscope.new`: `Can not scope on remote server.`
6. The RPC protocol goes from 6 to 7: two methods, and a datagram that is not JSON. `SDK_VERSION` goes from 4 to 5, because the shared module `sclang-rpc` gains the methods and `on("scope")`. Phase 4 of the roadmap then takes 6.
7. The keyboard shortcuts of the `Stethoscope` window stay out of this branch. `docs/plugins.md` lists them as a difference.

## Design

```mermaid
sequenceDiagram
  participant Widget as Widget
  participant Sclang as sclang: Scopes and RPCScope
  participant Server as scsynth
  Widget->>Sclang: scope, with numChannels, index, bufsize, zoom and rate
  Sclang->>Server: a Buffer of bufsize + 1 frames, a SynthDef, a synth at the tail of the root node
  Sclang-->>Widget: the id and the settings
  loop each page
    Server->>Server: record cycle frames after the trigger
    Server-->>Sclang: SendReply, with the cycle of the page
    Sclang->>Server: /b_getn, in parts of at most 1,633 floats
    Server-->>Sclang: /b_setn for each part
    Sclang-->>Widget: one OSC message /scope for each part
    Sclang->>Server: n_set t_capture 1 and the cycle, after the last part, 50 ms after the last trigger at least
  end
  Widget->>Sclang: unscope
```

### sclang: `quarks/RPC/classes/Scopes.sc`

`Scopes` holds the scopes by id, and the methods:

- `rpc_scope` without `scope` makes an `RPCScope` on `Server.default`. The defaults are those of `Server:scope`: index 0, `numChannels` from `options.numOutputBusChannels` when the index is 0, else 2, bufsize 4096, zoom 1, rate audio. A rate other than `audio` or `control` gets -32602.
- `rpc_scope` with `scope` changes that scope, or answers -32002 for an unknown id. Each setting goes through the setter that the control of the window calls: `rate_`, `index_`, `xZoom_` for zoom, `numChannels_`. A new bufsize sets `maxBufSize` and `cycleSpec`, as `setProperties` does.
- Both answer with the settings that sclang kept: `{ scope, numChannels, index, bufsize, cycle, rate }`.
- `rpc_unscope` removes the scope and calls its `quit`. It answers `{ removed }`, as `unsubscribe` does.
- `reset` quits every scope. `Objects.reset` calls it, so `hello` and `RPC.stop` stop the scopes with the subscriptions.
- `API.initClass` exposes `Scopes` with `RPC`, `Objects` and `Lang`.

`RPCScope` is the `Stethoscope` and the `BusScopeSynth` of the class library, without the window. It takes their code where it can:

- `*new` throws the error of a remote server, as `Stethoscope.new` does. The bus, `maxBufSize = max(bufsize, 128)`, `cycleSpec = ControlSpec(maxBufSize, 64, \exponential)` and `cycle = cycleSpec.constrain(1024 / zoom)` follow `initStethoscope`. The index stays inside `aBusSpec` or `cBusSpec`, and the channels from 1 to 128, as in the boxes of the window. The cycle is a whole number of frames.
- It joins `ServerTree` and `ServerQuit`, as `Stethoscope` does. After a boot and after Cmd+., `doOnServerTree` calls `run`. `doOnServerQuit` forgets the synth and the Buffer.
- `run` follows `BusScopeSynth:play`. It does nothing while the server does not run. Otherwise it makes a new Buffer when the channels or the bufsize changed, and a SynthDef `rpcScope<id>`. Then, in a `fork`: `send`, `server.sync` and `Synth.tail(RootNode(server), ...)`.
- The SynthDef reads `Select.ar(rate, [In.ar(busIndex, n), K2A.ar(In.kr(busIndex, n))])`, as `BusScopeSynth` does. `Phasor.ar(t_capture, 1, 0, 1e9)` counts the frames after the trigger. `BufWr.ar` writes at `frame.min(cycle)`, so the frames after the page go to the extra frame. `SendReply.ar(frame >= cycle, '/rpcScope<id>', cycle)` reports each page once. The synth starts with a page, without a trigger.
- On the reply, sclang asks for the `cycle × numChannels` samples with `/b_getn`, in parts of at most 1,633. It sends each `/b_setn` on with `RPC.sendMsg`, a new method that sends an OSC message to the last client. A reply that comes while no page is pending, such as one of a synth before Cmd+., goes nowhere.
- After the last part, sclang sends `t_capture` and the new cycle in one `n_set`. So a page in progress keeps its length. If a part does not come back within 1 s, sclang triggers the next page anyway. A timer of an older run does nothing.
- `index_` and `rate_` set the synth at once, as `setIndex` and `setRate` do. `numChannels_` and a new bufsize call `run`, as `setNumChannels` does.
- `stop` and `quit` follow `BusScopeSynth`: `n_free` between `/error -1` and `/error -2`. `quit` also frees the Buffer and the OSC functions, and leaves `ServerTree` and `ServerQuit`.

### The client

- The OSC message `/scope` has the type tags `,iiiii`, then one `f` for each sample. Its arguments are the id of the scope, the number of the page, `numChannels`, the frames of the page, the offset of the first sample, then the samples. The samples are interleaved, as in the Buffer.
- `packages/sclang-rpc/src/codec.ts`: `decodeScopePart(bytes)` reads that message, and gives undefined for anything else.
- `packages/sclang-rpc/src/client.ts`: a datagram that starts with `/` skips the `LineDecoder`. The client keeps the parts of the last page of each scope, and drops an older page when a newer one starts. It calls the listeners of `"scope"` with each whole page. `NotificationMethod` gains `"scope"`, and `NotificationParams<"scope">` is `ScopePage`.
- `packages/sclang-rpc/src/protocol.ts`: `ScopePage { scope, page, numChannels, frames, data: Float32Array }`, `ScopeInfo`, the methods `scope` and `unscope`, and `Info.protocol: 7`.
- `packages/sclang-rpc/src/service.ts`: the service records the scopes of its user, as it records the subscriptions. `dispose` calls `unscope` for each. A new client forgets them.

### The widget

- `plugins/example/plugin.config.ts` gets a second widget: `{ id: "example.scope", slot: "panel", title: "Scope", component: "./src/Scope.tsx" }`. `PluginSlot` renders it after the slider. The page alone shows it too, in `src/App.tsx`.
- `plugins/example/src/Scope.tsx` and `Scope.module.css` follow the `GridLayout` of `Stethoscope`. The first row holds the rate menu (Audio, Control), the index box, the channels box, a gap and the style menu (Tracks, Overlay, X/Y). Then come the canvas, with the vertical yZoom slider on its right, and the horizontal cycle slider.
- The props `numChannels`, `index`, `bufsize`, `zoom` and `rate` are optional, for the first call of `scope`. The panel gives none, so the widget shows `s.scope`. The layout editor of phase 4 can give them later.
- The rate menu, the boxes and the cycle slider call `scope` with the id. The controls then show the answer, which holds the values that sclang kept. A box sends its value on Enter, on blur and at each step of its arrows, like the action of a `NumberBox`. The cycle slider sends at most once per animation frame, through `oncePerFrame` of `src/scale.ts`.
- The style menu and the yZoom slider change only the canvas, as in `Stethoscope`. X/Y with one channel shows the warning of `setStyle` in the note under the canvas.
- The canvas draws the last whole page at each animation frame. The colors are those of `updateColors`: `rgb(255, 218, 0)` for audio and `rgb(125, 255, 205)` for control, on black. Tracks gives each channel its own band, Overlay puts all of them on one band, and X/Y draws channel 0 against channel 1. Each column of pixels draws a line from the minimum to the maximum of its samples, as `fill` does. A `ResizeObserver` and `devicePixelRatio` give the size of the canvas.
- `plugins/example/src/stethoscope.ts` holds the computations: the specs of the cycle and of yZoom, the columns of a channel and the colors. `stethoscope.test.ts` tests them.
- The connection follows `Slider.tsx`: `scope` when `useSclangReady` turns true, `unscope` in the cleanup, and `scope` again after a new hello. The error of a call shows in the note.

## Steps

Before each build or test run, check `ps` and `memory_pressure -Q`, and time the run with `/usr/bin/time -l`, as `CLAUDE.md` asks.

1. Make the branch `feat/scope-widget`, and copy this plan to `plans/scope-widget.md`.
2. The quark: `Scopes.sc`, `RPC.sendMsg`, `RPC.protocol = 7`, `API.initClass` and `Objects.reset`.
3. The client: `protocol.ts`, `codec.ts`, `client.ts`, `service.ts` and `index.ts`, with unit tests in `packages/sclang-rpc/test/unit/`:
   - `codec.test.ts`: the decoder reads the ints and the big-endian floats. It gives undefined for another address or for other type tags.
   - `client.test.ts`: a response after an OSC datagram still reaches its caller. The parts of a page, in any order, give one `scope` event. A newer page drops an older one. `onNotification` gets no page.
   - `service.test.ts`: `dispose` calls `unscope` for the scopes of its user. `scope` with an id adds no scope. A new client forgets the scopes.
   - `client.typecheck.ts`: `protocol satisfies 7`, the params of `scope`, and `on("scope")` with a `Float32Array`.
4. Protocol 7 in the other places that name 6: `driver.mjs` of run-sc-app, `rpc.test.ts`, `ide.test.ts`, `lsp.test.ts`, and `test/bridge/connection.test.ts` of `sclang-rpc-bridge`. The fake WebSocket of `driver.mjs` also answers `scope` with the defaults, and `unscope` with `{ removed: true }`.
5. `packages/sclang-rpc/test/sclang/scope.test.ts`, with the real sclang and scsynth. Each test boots a server on a free UDP port, with `numInputBusChannels = 0` so that macOS asks for no microphone. It quits the server at the end. The tests scope private busses, so nothing sounds.
   - A page holds `cycle` consecutive samples. A ramp of sample numbers on a bus gives steps of 1 in each page, from its first sample. This test settles the output of `Phasor` at the trigger.
   - Two channels arrive interleaved, in their order.
   - `scope` answers the defaults of `Server:scope`.
   - `scope` with an id changes the bus and the cycle of the next pages.
   - `unscope` stops the pages, and `hello` stops every scope.
   - After `thisProcess.stop`, the pages start again through `ServerTree`.
   - A scope made before the boot sends pages after it.
   - At most 21 pages arrive in 1 s.
   - A remote server gets `Can not scope on remote server.`
   - `rate: "control"` scopes a control bus.
6. The contract: `SDK_VERSION` 5 in `packages/sclang-rpc-bridge/src/plugin.ts`, and 6 for phase 4 in `plans/roadmap.md`.
7. The widget: `stethoscope.ts` and its tests, `Scope.tsx`, `Scope.module.css`, `plugin.config.ts` and `App.tsx`.
8. The docs:
   - `docs/rpc.md`: a section on the scopes and on the OSC message `/scope`, and `hello`. "Where the RPC differs" gets `unscope`, and the Buffer and `/b_getn` in place of `ScopeOut2` and the shared memory.
   - `docs/bridge.md`, `quarks/RPC/README.md` and the comment of `Transport`: a datagram of sclang is a JSON line or an OSC message `/scope`.
   - `docs/plugins.md`: the two widgets, and a section on the scope like the one on the slider, with the shortcuts that it lacks.
   - `docs/architecture.md`, `docs/development.md` and `CLAUDE.md`: the scope next to the slider, and `Scopes` next to `RPC`, `Objects` and `Lang`.
   - The skill run-sc-app: the counts of the tests, and the scope in the flows of the example.
9. The checks below, then a PR.

## Verification

- `npm test`, `npm run build` and `cargo test` pass. The bridges do not change, so `cargo test` only shows that.
- `npm run test:sclang` passes, with the type check of the recorded messages. The count of scsynth processes is the same before and after.
- run-sc-app with the fake WebSocket and `SC_APP_PLUGINS_DIR`: both widgets draw, every class starts with the id `example`, and `calls` shows `scope`.
- run-sc-app on the page alone with the real sclang: after `main.scd`, the canvas holds pixels of `rgb(255, 218, 0)`. An index on a private bus, such as 10, gives a flat line. After `thisProcess.stop` the pages go on, flat. `main.scd` brings the sine back.
- The real app under `npm run tauri dev`: a screenshot shows the sine of the example in the panel, under the slider. Each control changes the scope.
- The cost: the CPU of sclang with `ps`, for 10 s with one scope at the defaults and 10 s without. The PR records both numbers.

## Done

Measured on 2026-12-08, on this branch:

- `npm test` passes 98 tests: 39 of `sclang-rpc`, 34 of `sclang-rpc-bridge`, 20 of the app and 5 of the example. `npm run test:sclang` passes 48 tests in 26 s, with the type check of the recorded messages. `npm run build` and `cargo test` pass.
- The smoke test of run-sc-app with the example passes 20 checks of 21. The check that fails, `status bar shows a gone sclang`, also fails on `main`, as `TODO.md` records.
- One scope at the defaults sends 19.6 pages a second, of 2 channels of 1024 frames. It takes sclang from 0.1 % to 1.1 % of a CPU, and scsynth from 0.6 % to 0.9 %.
- In the page of the app with the real sclang, the canvas follows each change: the sine of `main.scd` takes 21 rows of 200, a private bus 1 row, and 2 channels give 2 bands. After `thisProcess.stop` the pages go on, flat, and `main.scd` brings the sine back.

What changed against the text above:

- An `rs dev` of the user and the sclang of an IDE held the ports 3001, 57131 and 57120. So the flows ran as "Plugins in the page of the app" on free ports, and not on the page alone.
- The check of the canvas reads the rows with a lit pixel. The exact color fails, because the edges of a thin wave are anti-aliased.
- Cmd+. in the editor of the page with `--real` did not reach sclang, while Cmd+Enter did. The flows sent `thisProcess.stop` on the stdin of sclang. The skill run-sc-app records it.
