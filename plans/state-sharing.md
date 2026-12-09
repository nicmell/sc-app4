# Plan: share state between the frontend and sclang

The next session follows this plan. The session of 2026-12-04 found a bug in the slider of the example plugin. This plan holds what it found and the solution that it proposes. It also lists the differences between the RPC and SuperCollider, and the changes that they call for in the quark. `docs/rpc.md` describes the RPC as it is now.

Iteration 2 made the changes of the rows Done, fixed the slider, and added the rows that the source of SuperCollider showed. The tab "Iterazione 2" of the document [sc-app: stato condiviso tra frontend e sclang](https://claude.ai/artifact/N421Gv7YDa15bX5o5TLnvy) holds its report, with a recommendation for each open row.

## Goal

- Read the code of SuperCollider again, in `../supercollider` at the tag `Version-3.14.1`, the version that runs. Check the differences below, and find the ones that this plan misses.
- Choose the most pertinent way to share state between the frontend and sclang through the RPC.
- Keep the principle of `CLAUDE.md`. The RPC and the example plugin behave like base SuperCollider or like the windows of JITLib (`JITGui`). They add no behavior of their own.
- Decide the open rows of [the differences](#differences-between-the-rpc-and-supercollider), then fix the slider.

## The bug

### What the user saw

- The user evaluated `~freq = 220`, from the editor of the app or from VS Code. Then `plugins/example/src/Slider.tsx` logged `RpcError: ERROR: Message 'getSynchronous' not understood.`, and the slider stayed disabled.
- `~freq.set(220)` changes the sound, but the slider does not move.

### The mechanism

1. `main.scd` puts a control bus in `~freq`. With `~freq.asMap`, it maps the control `freq` of its synth to that bus.
2. `~freq = 220` does not write to the bus. It replaces the bus with the Integer 220.
3. The subscription of the slider checks `~freq` every 0.25 s in a `SkipJack`. It compares the class, the `asString` and the size. They differ, so it sends `changed`.
4. On `changed`, the slider calls `perform` with `getSynchronous` on `~freq`. 220 does not understand it, so the request fails.
5. The slider then has no value. It disables itself, and its note says, wrongly, that `main.scd` boots the server.
6. The sound does not change: the synth still reads the old bus, and no variable holds that bus now.
7. A reload of the page runs `main.scd` again. `~freq !? (_.free)` calls `Object:free` on 220, which does nothing, and `~freq` gets a new bus at 440. The old bus stays allocated on the server.
8. `~freq.set(220)` sends `/c_set` to the server. The `asString` of a bus, such as `Bus(control, 0, 1, localhost)`, does not hold its value. So the subscription sees no change.

### Measurements

On 2026-12-04, a separate sclang without a server gave these results:

| Expression                                                             | Result                                               |
| ---------------------------------------------------------------------- | ---------------------------------------------------- |
| `220.respondsTo(\getSynchronous)`                                      | false                                                |
| `220.respondsTo(\free)`                                                | true, from `Object:free`, which returns `this`       |
| `220.respondsTo(\set)`                                                 | false                                                |
| `Objects.snapshot(bus)`, before and after `bus.set(300)`               | equal                                                |
| `Objects.snapshot(bus)` and `Objects.snapshot(220)`                    | different                                            |
| `Objects.snapshot(220)` and `Objects.snapshot(221)`                    | different                                            |
| `(freq: 1).use { Routine { ~freq.yield } }`, then `next` outside `use` | 1: a Routine keeps the environment where it was made |

The user saw that `~freq.set(220)` changes the sound and leaves the slider in place.

## How SuperCollider shares state

The paths are in `SCClassLibrary` of SuperCollider 3.14.1.

- `Bus:set` sends `/c_set` to the server, and does nothing else (`Common/Control/Bus.sc`). The language keeps no value of a bus, and calls no `changed`.
- `Bus:getSynchronous` reads the value in the shared memory of a local server, through `Server:getControlBusValue`. `Bus:get` asks the server with `/c_get`, and gives the answer to an action.
- `Object:changed(what ... moreArgs)` calls `update(this, what ... moreArgs)` on each dependant (`Common/Core/Object.sc`). `SimpleController` maps each `what` to a function (`Common/Core/Model.sc`). Only the objects that call `changed` use this mechanism. `Pdef:set` calls it, and so does `NodeProxy:set`: its `ProxyNodeMap` passes `changed` on to the proxy (`JITLib/ProxySpace/NodeMap.sc`). `Bus:set` does not.
- `SkipJack(updateFunc, dt = 0.2, stopTest = false, name = "anon", clock, autostart = true)` runs on `AppClock` by default (`Common/Control/SkipJack.sc`). It starts again after Cmd+., and `SkipJack.stop(name)` stops it by its name. An error in `updateFunc` goes to the post window and stops its Routine. Cmd+. starts it again, inside the stopped call: the expression that raised the error gives the error as its value.
- `Object:tryPerform(selector ... args)` checks `respondsTo(selector)` first (`Common/Core/Object.sc:116`). If the object responds, it calls the method. If not, it returns nil. `interpretPrintCmdLine` uses it, as in `doc.tryPerform(\path)`.
- `Interpreter:interpretPrintCmdLine` (`Common/Core/Kernel.sc`) runs `preProcessor`, compiles `cmdLine`, and sets `nowExecutingPath` from SC IDE or from `Document.current`. Then it evaluates the code, calls `codeDump`, and posts `->` and the result. `History` records each line through `codeDump`.
- In SC IDE, a new `Document` has no environment of its own, so its code runs in `currentEnvironment` (`scide_scqt/ScIDE.sc`). Code can set its `envir`. When the document comes to the front, it pushes that environment. When it goes to the back, it restores the one before.

## How a JITGui follows its object

The windows of JITLib do not use dependants. Each `JITGui` follows its object with a `SkipJack` (`JITLib/GUI/JITGui.sc`):

- `makeSkip` runs `checkUpdate` every 0.1 s. Its `stopTest` ends the `SkipJack` after the window closes.
- `getState` returns the state that the window shows. `checkUpdate` compares it with `prevState` with `==`. If they differ, it updates the views that changed, and keeps the new state in `prevState`.
- A view of text or numbers with the focus keeps its value (`JITGui.sc:199`, `ProxyMonitorGui.sc:232`). A slider always takes the new value.
- `EnvirGui` shows the values of an environment, and writes with `object.put(key, value)`. `NdefParamGui` shows the `getKeysValues` of a NodeProxy, and writes with `object.set(key, value)`.
- No window of JITLib, and none of `Common/GUI`, reads the value of a bus.

## The solution

### Behavior

- `~freq` stays a control bus, and `main.scd` does not change. `~freq.set(220)` changes the sound, as in SuperCollider.
- The slider follows the value of the bus like a `JITGui`: a `SkipJack` in sclang reads `~freq.getSynchronous`.
- `~freq = 220` replaces the bus, and the sound does not change, as in SuperCollider. The slider shows that `~freq` is not a control bus. After a reload, `~freq` holds a bus again, and the slider follows it.

### The quark

- `subscribe` becomes the `checkUpdate` of a `JITGui`:
  - Its period is `dt`, 0.2 s by default, as in `SkipJack`. `dt` replaces `interval`.
  - Without `selector`, the state is the target. With `selector`, the state is what `target.tryPerform(selector ... args)` returns, with `kwargs` as keyword arguments.
  - The subscription compares each state with the state before with `==`. If they differ, it sends `changed`.
  - A ~variable that does not exist is nil, so `subscribe` accepts it.
  - An error in the method goes to the post window and stops the subscription, as in a `SkipJack`.
- In every method, a target `env` whose ~variable does not exist resolves to nil. `perform` and `inspect` then work on nil, as SuperCollider does.
- The protocol goes from 5 to 6, because `subscribe` changes.

### The client and the plugin

- `protocol.ts`: `subscribe` takes `target`, `selector`, `args`, `kwargs` and `dt`.
- `Slider.tsx`:
  - It subscribes once to `{ env: "freq" }`, with `selector: "getSynchronous"` and `dt: 0.1`, like a `JITGui`.
  - It takes the value from the result and from each `changed`. So `read()` goes away, and so does the loop that subscribes again every 500 ms.
  - If the value is not a number, it disables itself, and its note says that `~freq` is not a control bus.
  - It writes with `perform` of `set`, which runs `~freq.set(value)`, at most once per frame, as now.
- The slider has no filter for the focus, because a `JITGui` always updates its sliders. If jumps appear during a drag, they come from the delay between the page and sclang. Then discuss them before a change.

### Tests and docs

- In `packages/sclang-rpc/test/sclang/objects.test.ts`:
  - `subscribe` with `selector`: a change of the result sends `changed` with the new value. A new object that does not respond to the selector sends `changed` with nil. Check the objects with `respondsTo` first, because `Object` defines many selectors, such as `value` and `size`.
  - `subscribe` on a ~variable that does not exist: the result is nil. Then an assignment to the ~variable sends `changed`.
  - The lines 57 and 107 expect -32002 for a missing ~variable, so they change.
  - `interval` becomes `dt`.
- `docs/rpc.md`: the entries of `subscribe` and of the targets, and the section of the differences.
- `docs/plugins.md`, lines 199 to 203: the slider.
- `.claude/skills/run-sc-app/SKILL.md`: the flow of the slider.

### Checks

- `npm run test:sclang` and `npm test` pass.
- On the page of the plugin alone, with the real sclang and the driver of `run-sc-app`:
  - `~freq.set(220)` on the stdin of sclang moves the slider.
  - `~freq = 220` disables the slider and shows its note, and the sound stays.
  - A reload brings the slider back.
  - A drag of the slider shows whether it jumps.
- The same in the app, with `npm run tauri dev`.
- The ports 3001, 57131 and 57120 must be free: a running `npm run tauri dev` holds them.

### Rejected alternatives

- `~freq` as a number, with a `SkipJack` in `main.scd` that copies it to the synth. With it, an assignment changes the sound, and a plain environment of SuperCollider never does that.
- The page asks `getSynchronous` every 0.1 s with `perform`. Then the loop runs in the page instead of a `SkipJack` in sclang, and each check crosses the bridge.
- `subscribe` with code that gives the state, like the function of a `SkipJack`. Then the quark compiles code of the client for each subscription, as `eval` does. `selector`, `args` and `kwargs` keep the signature of `performArgs`.
- A synth with `SendReply` and `Changed.kr`, which sends each new value of the bus. It needs one synth for each value.

## Differences between the RPC and SuperCollider

`docs/rpc.md` lists the differences as they are now. This table adds the change that each one calls for. Status "Done": iteration 2 made the change. Status "Open": a next session decides it.

| RPC now                                                                                                                                                         | SuperCollider                                                                                                             | Change                                                                                 | Status |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------ |
| `subscribe` compares class, `asString` and size.                                                                                                                | `checkUpdate` compares `getState` with `==`.                                                                              | Compare with `==`.                                                                     | Done   |
| `subscribe` calls its period `interval`, 0.25 s by default.                                                                                                     | `SkipJack` calls it `dt`, 0.2 s by default.                                                                               | `dt`, 0.2 s.                                                                           | Done   |
| `subscribe` refuses a ~variable that does not exist.                                                                                                            | That ~variable is nil.                                                                                                    | Accept it as nil.                                                                      | Done   |
| A target `env` gives -32002 for a missing ~variable.                                                                                                            | That ~variable is nil.                                                                                                    | Resolve it to nil.                                                                     | Done   |
| A subscription reads a target that does not resolve, such as a released handle, as nil.                                                                         | An error stops the `SkipJack`.                                                                                            | An error, or nil: handles and pins have no equivalent in SuperCollider.                | Open   |
| `eval` does not call `codeDump`.                                                                                                                                | `interpretPrintCmdLine` calls it, and `History` records the line.                                                         | Call `codeDump`. Then `evalResult` also reaches the client for its own `eval`.         | Open   |
| `eval` posts the result only with `post`.                                                                                                                       | `interpretPrintCmdLine` always posts `->` and the result.                                                                 | Always post.                                                                           | Open   |
| `eval` sends an error back, and does not post it.                                                                                                               | The error goes to the post window.                                                                                        | Post it, and send it back.                                                             | Open   |
| `eval` calls its code `code`.                                                                                                                                   | `Interpreter:compile` calls it `string`.                                                                                  | Rename it.                                                                             | Open   |
| `eval` with `document` uses an environment for each document.                                                                                                   | Documents share `currentEnvironment`. A document has its own only after code sets `envir`.                                | Follow the `Document` of SC IDE.                                                       | Open   |
| `inspect` shows items and keys.                                                                                                                                 | The `Inspector` shows `slotAt` of each slot.                                                                              | Show the slots.                                                                        | Open   |
| `release` drops handles.                                                                                                                                        | `Object:release` removes the dependants.                                                                                  | Give it another name.                                                                  | Open   |
| The notification `changed` comes from a `SkipJack`.                                                                                                             | `changed` notifies the dependants.                                                                                        | Give it another name.                                                                  | Open   |
| `eval` runs the function inside `use` of the environment, which restores `currentEnvironment`: a push in the code, such as `ProxySpace.push(s)`, does not stay. | `interpretPrintCmdLine` calls `value` on the function, and the push stays.                                                | Run the code as `interpretPrintCmdLine` does.                                          | Open   |
| After a compile error, `eval` answers -32001, and calls no `codeDump`.                                                                                          | `interpretPrintCmdLine` calls `codeDump` with nil as the function, and posts `-> nil`.                                    | Run the code as `interpretPrintCmdLine` does.                                          | Open   |
| `eval` runs on `AppClock`, so `thisThread.clock` is `AppClock`.                                                                                                 | From the stdin of sclang, `interpretPrintCmdLine` runs with `SystemClock`.                                                | None: Qt needs `AppClock`.                                                             | Open   |
| The result of `eval` lists the ~variables that the code changed.                                                                                                | No such list.                                                                                                             | Drop it: no client reads it.                                                           | Open   |
| `document.setCurrent` only sets `Document.current`.                                                                                                             | `setActiveDocByQUuid` also calls `didResignKey` and `didBecomeKey`, which restore and push the environment of a document. | Call them.                                                                             | Open   |
| `Document.findByQUuid` creates a missing document, and `allDocuments` is a dictionary.                                                                          | `findByQUuid` gives nil, and `allDocuments` is an Array.                                                                  | Keep the creation, which the LanguageServer quark needs. Make `allDocuments` an Array. | Open   |

Handles, `roots`, pins and `hello` have no equivalent in SuperCollider. They serve the connection of a remote client, so they stay. `inspect` returns data where `Object:inspect` opens a window: the client draws the window, so that stays too.
