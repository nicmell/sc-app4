# The RPC

A client talks to the RPC quark in sclang with JSON-RPC 2.0, through a bridge or directly over UDP. A request is the OSC message `/rpc` with the type `,b` and the JSON text, in one datagram to the language port of sclang. A response or a notification is one line of JSON in one datagram. The pages of a scope come as OSC messages `/scope` instead, as [Scopes](#scopes) tells. `packages/sclang-rpc/src/protocol.ts` holds the types of every method and notification, and of the pages.

## Methods

The quark defines each method as a class method `rpc_<method>` in `quarks/RPC/classes/`. Each entry below starts with the SuperCollider code that the method runs. [Where the RPC differs from SuperCollider](#where-the-rpc-differs-from-supercollider) lists the names and the behaviors that SuperCollider does not have.

### Session

- `hello`: `Objects.reset`, then the `Info` of sclang, from `Main.version`, `Platform.ideName`, `NetAddr.langPort` and `thisProcess.pid`. [Objects and handles](#objects-and-handles) tells what `Objects.reset` does.
- `methods`: the methods of the namespace `rpc`, such as `eval`.
- `apis`: the other methods, as `<namespace>.<selector>`, such as `lsp.start`.

### Code

- `eval`: `thisProcess.interpreter.preProcessor`, then `code.compile`, then `environment.use(function)`.
  - Without `document`, the environment is `currentEnvironment`. With `document`, it is the environment of that document.
  - While the code runs, `thisProcess.nowExecutingPath` is `path`.
  - With `post`, the quark posts `->` and the result.
  - The result is the `ObjectRef` of the value, and the ~variables that the code created, replaced or removed.
  - A compile error gives the error -32001.
- `history`: the first `limit` lines of `History.current.lines`, which are the newest, and `History.started`. `limit` is 100 by default.

### Objects

- `inspect`: the slots of the target, like the `Inspector` of SuperCollider.
  - The slots of an object are its instance variables. A collection has its items instead, and a dictionary has its keys in alphabetical order.
  - `offset` and `limit`, 0 and 100 by default, select a page of the slots.
  - `extra` holds what a describer adds: the source of a Function, the controls of a SynthDef, or the source of a NodeProxy. `RPC.addDescriber(className, function)` adds a describer.
- `perform`: `target.performArgs(selector, args, kwargs)`. Without `kwargs`, it is `target.performList(selector, args)`.
- `release`: drops handles, and with them the references of the quark to their objects. `all` drops every handle.
- `roots`: `currentEnvironment`, `topEnvironment`, `thisProcess.interpreter` and the pins. If their classes exist, it also gives `Document.allDocuments`, and the `all` of `Ndef`, `Pdef`, `Tdef`, `Pdefn` and `Fdef`.
- `pin`, `unpin`: give an object a name, so that the target `{ pin: name }` finds it. Pins stay after `hello`.
- `subscribe`, `unsubscribe`: a `SkipJack` for each subscription, like the `checkUpdate` of a `JITGui`. [Subscriptions](#subscriptions) tells how it works.
- `watchEnvironment`: if `enabled` is true, `EnvironmentRedirect(currentEnvironment).dispatch_(function).push`. If it is false, `pop`. The function sends `envChanged` with the key and the `ObjectRef` of the new value.

### Scopes

- `scope`: `Server:scope(numChannels, index, bufsize, zoom, rate)` on `Server.default`, with its defaults. The index is 0, and `numChannels` comes from `options.numOutputBusChannels` when the index is 0, else it is 2. The bufsize is 4096, the zoom 1 and the rate audio.
  - The answer holds the settings that sclang kept: `scope`, the id of the scope, then `numChannels`, `index`, `bufsize`, `cycle` and `rate`. `cycle` is the number of frames of a page, and zoom 1 gives 1024.
  - With `scope`, the method changes that scope like the controls of the window of a `Stethoscope`: `rate_`, `index_`, `xZoom_` for the zoom, and `numChannels_`. A new bufsize sets the size of the buffer and the range of the cycle, as `setProperties` does.
  - The settings stay inside the specs of the window: the index inside the busses of its rate, the channels from 1 to 128, and the cycle from 64 frames to the bufsize.
  - A remote server gets the error of `Stethoscope.new`: `Can not scope on remote server.`
- `unscope`: closes the scope, like the window of a `Stethoscope`, whose `quit` frees the synth and the buffer.

### Class library

- `classes`: the names of `Class.allClasses`, without the metaclasses.
- `classInfo`: the class of `name`, with its superclass, file, variables, methods and subclasses. The arguments of each method have their defaults as code, from `prototypeFrame`.

### APIs of the quark

- `lsp.available`, `lsp.start`, `lsp.message`: the LanguageServer quark, which runs only with `sclang -i rpc`.
- `document.setCurrent`: `Document.current = document`, for the document of `uri`.

## Notifications

| Notification | Cause |
| --- | --- |
| `evalResult` | `interpretPrintCmdLine` evaluated code, from the stdin of sclang, from SC IDE or from another editor. It calls `codeDump`, and `codeDump` calls the quark. The `ref` has no handle. |
| `changed` | A subscription sees a change. |
| `envChanged` | A ~variable gets a new value while `watchEnvironment` is on. |
| `lsp` | The language server sends a message. |
| `unreachable` | Nothing listens at the port of sclang. The bridge sends it, not the quark. |

## Errors

| Code | Cause |
| --- | --- |
| -32700 | The request is not JSON. |
| -32600 | The request has no method. |
| -32601 | No method has this name. |
| -32602 | A parameter is missing or wrong, such as a target without a kind, or an unknown class for `classInfo`. |
| -32000 | sclang raised an error, and `data.class` is its class. Without `data`, the method needs `sclang -i rpc` or the LanguageServer quark. |
| -32001 | The code of `eval` does not compile. |
| -32002 | The handle, the pin, the class or the interpreter variable of a target does not exist, or the document does not exist. |
| -32003 | The language server has not started. |
| -32004 | The response does not fit in one datagram. |

## Objects and handles

- An object description, `ObjectRef`, has a `handle` for every object but nil, Boolean, numbers, Symbol and Char. The quark keeps the object while its handle lives.
- A target names the object of a method: a `handle`, an `env` variable without the tilde, an interpreter variable from `a` to `z`, a `pin` or a `class`. A ~variable that does not exist is nil, as in SuperCollider.
- An argument of `perform` is a tagged value, such as `{ "float": 220 }`, `{ "sym": "freq" }` or `{ "ref": target }`. `Objects.decode` turns it into an object.
- `hello` calls `Objects.reset`. It releases every handle, stops every subscription, closes every scope and turns off `watchEnvironment`. Without a connection, sclang has no other sign that a page went away, so a page says hello after each new connection.

## Subscriptions

A subscription follows an object like a window of JITLib, a `JITGui`, follows its own. A `SkipJack` runs `checkUpdate` at regular times. `checkUpdate` reads the state and compares it with the state before, with `==`. If they differ, it updates the window.

```mermaid
sequenceDiagram
  participant Client as Client
  participant Quark as RPC quark
  Client->>Quark: subscribe, with the target env freq and the selector getSynchronous
  Quark-->>Client: the id of the subscription, and the ref of the state
  loop every dt, 0.2 s by default, in a SkipJack
    Quark->>Quark: resolve the target, read the state, compare it with the state before
  end
  Quark-->>Client: changed, with the id and the ref of the new state, when they differ
  Client->>Quark: unsubscribe, with the id
```

- Each subscription is `SkipJack(updateFunc, dt, false, "rpc" ++ id)` on `AppClock`. `dt` is 0.2 s by default, as in `SkipJack`. A `JITGui` uses 0.1 s.
- Without `selector`, the state is the object of the target. With `selector`, the state is `target.tryPerform(selector, *args)`, with `kwargs` as keyword arguments. If the object does not respond to the selector, `tryPerform` gives nil.
- The answer of `subscribe` holds the `ref` of the state, and each `changed` holds the `ref` of the new state.
- A change inside the same object, such as `~list.add(1)`, gives a state equal to the state before. So without a selector, only a new object sends `changed`, as in the base `JITGui`.
- A subscription resolves its target again at each check, so it sees a ~variable that gets a new value. A ~variable that does not exist is nil, so `subscribe` accepts it.
- A target that stops resolving, such as a released handle, reads as nil.
- If the method of the selector raises an error at the first read, `subscribe` answers with that error, as `perform` does, and starts no subscription.
- Later, an error in the method goes to the post window and stops the subscription, as in any `SkipJack`. Cmd+. starts it again. The check that the error stopped then goes on, with the error as its state, so the first `changed` holds the error.
- Like every `SkipJack`, a subscription starts again after Cmd+.

## Scopes

A scope works like a `Stethoscope` and its `BusScopeSynth`: a synth at the tail of the root node reads the bus. The samples take another path, because only the Qt `ScopeView` reads the shared memory where `ScopeOut2` writes.

```mermaid
sequenceDiagram
  participant Client as Client
  participant Quark as RPC quark
  participant Server as scsynth
  Client->>Quark: scope
  Quark->>Server: a Buffer of bufsize + 1 frames, and the synth
  Quark-->>Client: the id and the settings
  loop each page
    Server->>Server: record cycle frames after the trigger
    Server-->>Quark: SendReply
    Quark->>Server: /b_getn, in parts of at most 1633 samples
    Server-->>Quark: /b_setn
    Quark-->>Client: one OSC message /scope for each part
    Quark->>Server: the next trigger, 50 ms after the one before at least
  end
  Client->>Quark: unscope
```

- The synth records one page of `cycle` frames into a Buffer at each trigger, and reports it with `SendReply`.
- sclang reads the page with `/b_getn`, in parts of at most 1633 samples, the limit that `Buffer:getToFloatArray` uses. It sends each part to the client as the OSC message `/scope`, of at most 8200 bytes.
- The type tags of `/scope` are `,iiiii`, then one `f` for each sample. The ints are the id of the scope, the number of the page, `numChannels`, the frames of the page and the offset of the first sample. The samples are interleaved, as in the Buffer.
- After the last part, sclang triggers the next page, at least 50 ms after the trigger before, the `updateInterval` of a `ScopeView`. So a page never mixes two moments, and a scope sends at most 20 pages a second.
- The client tells an OSC message from a JSON line by the first byte of the datagram: `/` or `{`. `SclangClient` joins the parts of each page, and gives the whole page, a `ScopePage`, to the listeners of `on("scope")`. A part of a page that a newer page overtook goes nowhere.
- After a boot and after Cmd+., the scope runs again through `ServerTree`, as a `Stethoscope` does. While the server does not run, the scope waits for it.
- Measured on 2026-12-08: one scope at the defaults, 2 channels of 1024 frames at 19.6 pages a second, took sclang from 0.1 % to 1.1 % of a CPU, and scsynth from 0.6 % to 0.9 %.

## Where the RPC differs from SuperCollider

- `eval` calls its code `code`. `Interpreter:compile` calls it `string`.
- `eval` does not call `codeDump`, but `interpretPrintCmdLine` does. So `History` does not record the code of `eval`, and no `evalResult` goes out for it.
- `eval` posts the result only with `post`. `interpretPrintCmdLine` always posts it.
- `eval` sends an error of the code back to the client, and does not post it. `interpretPrintCmdLine` posts it.
- After a compile error, `interpretPrintCmdLine` still calls `codeDump`, with nil as the function, and posts `-> nil`. `eval` answers with -32001. In both, the compiler posts its error.
- `eval` runs the function inside `use` of the environment, which restores `currentEnvironment` at the end. So an environment that the code pushes, such as `ProxySpace.push(s)`, is no longer current after `eval`. `Environment.stack` still keeps the entry of the push. `interpretPrintCmdLine` calls `value` on the function, and the push stays.
- `eval` runs on `AppClock`, through `defer`, because Qt refuses calls outside it. So `thisThread.clock` is `AppClock` in the code. In `interpretPrintCmdLine`, called from the stdin of sclang as SC IDE does, it is `SystemClock`.
- The result of `eval` lists the ~variables that the code created, replaced or removed. SuperCollider has no such list.
- With `document`, `eval` runs in an environment of that document, whose parent is `topEnvironment`. In SC IDE, a document has no environment until code sets its `envir`, so all documents share `currentEnvironment`.
- `document.setCurrent` sets `Document.current`. In SC IDE, `Document.setActiveDocByQUuid` also calls `didResignKey` on the document before and `didBecomeKey` on the new one. They restore and push the environment of a document, and call its `endFrontAction` and `toFrontAction`.
- The `Document` of the quark creates a missing document in `findByQUuid`, like the `LSPDocument` of the LanguageServer quark. It keeps `allDocuments` in a dictionary by URI. In SC IDE, `findByQUuid` gives nil for an unknown document, and `allDocuments` is an Array.
- `inspect` returns the slots. `Object:inspect` opens a window, which shows `slotAt` of each slot: for a dictionary or a set, its inner array.
- `release` drops handles of the quark. `Object:release` removes the dependants of an object.
- A subscription reads a target that does not resolve as nil. In a `SkipJack`, an error goes to the post window and stops the task.
- The notification `changed` comes from a `SkipJack`. In SuperCollider, `changed` is the method that calls `update` on the dependants of an object.
- `unscope` closes a scope. In SuperCollider, the window of a `Stethoscope` closes, and its `quit` frees the synth and the buffer.
- A scope reads each page from a Buffer with `/b_getn`, and records one page per trigger, at most every 50 ms. A `Stethoscope` reads the shared memory of `ScopeOut2`, where its synth writes every page.
- `scope` keeps the index and the channels inside the specs of the window from the start. A `Stethoscope` keeps them inside only in its boxes.
- The style and the yZoom of a scope belong to its view, so the RPC has neither. The widget of the example keeps them.

## The API registry

- `API` registers the `rpc_*` methods of `RPC`, `Objects`, `Lang` and `Scopes` in the namespace `rpc`. A request names them without a prefix.
- `API` loads the `apis/*.rpc.scd` files of the installed quarks. Each file returns an Event of functions, which become the methods `<file>.<selector>`, such as `lsp.start` and `document.setCurrent`.
- The quark answers each request at its address, and sends notifications to the address of the last request.
