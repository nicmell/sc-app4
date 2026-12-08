# Plan: sclang starts from the page, with the include paths of the plugins

## Context

Today the Tauri process starts sclang before it opens the window, and the page evaluates the `main.scd` of each plugin once sclang answers. The output of sclang goes to the terminal of the app, not to the window. The example's `main.scd` holds the synth of the slider and the scope engine as closures, because interpreted code cannot define a class. Its methods `example.scope` and `example.unscope` exist only after the page evaluates it (Gap 2).

The user wants this instead:

- A plugin lists folders that go to the include paths of sclang, in place of `main.scd`.
- The app does not start sclang at its start. The page starts it through a Tauri command, with the include paths of the plugins. Events on a channel carry the bytes of stdout and stderr to the output panel.
- A loader shows until sclang runs.
- The example holds its scope engine as a class. `example.scope` and `example.unscope` keep their names and parameters.
- The reset functions of `API.sc` go. `RPC.sendMsg`, runtime `API.add`, `call` and `onOsc` stay.
- The example gets an npm script that starts sclang with its include path.
- The code of `sclang-rpc` does not change.

The user took these decisions on 2026-12-08:

1. The start command stops a running sclang and starts a new one. A reload of the window recompiles the classes and leaves nothing of the old page. A reload also reboots the server.
2. A `StartUp` function in the example's classes boots the server and plays the synth on `~freq`, so the slider stays as it is. The tests choose their server with a fixture class.
3. Rust reads the `manifest.json` of each plugin folder and resolves the include paths inside it. The page passes only its channel.
4. The loader covers the editor and the plugin panel until sclang answers. The output panel stays visible, so a failed compile of the class library shows.

Measured on 2026-12-08: with `--include-path <folder>`, sclang compiles the classes of the folder, and `API.load` loads its `apis/*.rpc.scd` files. A probe folder with `classes/ProbeEngine.sc` and `apis/probe.rpc.scd` gave `probe.answer` in `API.paths`. So the example's methods need no new code in the quark. Gap 2 goes away, because the methods exist before sclang answers anything.

## Design

### The plugin contract (`packages/sclang-rpc-bridge`)

- `plugin.ts`: `PluginConfig.includePaths?: string[]` replaces `main`. `PluginManifest` gets `includePaths: string[]`, relative to its folder. `PluginDefinition.main` goes. `SDK_VERSION` goes from 5 to 6.
- `rstack/config.ts` checks `includePaths`:
  - It must be a list of strings.
  - Each path is a folder inside the root of the plugin, not the root itself.
  - No path appears twice, and no path holds another, because sclang would compile those classes twice.
  - A config with `main` fails with a message that names `includePaths`, as the old `bridge` key does now.
- `rstack/definition.ts` drops `main`.
- `rstack/library.ts`:
  - It drops the `.scd` rule.
  - It copies each folder into `dist/lib` with `output.copy`.
  - It keeps those folders in `cleanDistPath.keep`, so that a watch build never empties a folder that sclang is about to read.
  - It writes `includePaths` into `manifest.json`.

### The quark (`quarks/RPC`)

- `API.sc` loses `resets`, `addReset` and `reset`, and `Objects.reset` loses its call to `API.reset`. `hello` again only stops subscriptions and releases handles.
- `packages/sclang-rpc/test/sclang/api.test.ts` loses its two tests of the reset functions. The tests of runtime `API.add` and of `RPC.sendMsg` stay.

### The example (`plugins/example`)

`main.scd` goes. The new folder `sclang/` is the include path of the example:

- `sclang/classes/ExampleScope.sc`: the engine of `main.scd`, as a class modeled on `Stethoscope` and `BusScopeSynth`.
  - One instance per scope. `ExampleScope.all` maps each id to its scope, in place of `Library.at(\example, \scopes)`.
  - `*new` takes the arguments of `Server:scope`, and refuses a remote server with the error of `Stethoscope.new`.
  - `setProperties` and `quit` keep the names of `Stethoscope`. `settings` gives the answer of `example.scope`.
  - `doOnServerTree` and `doOnServerQuit` replace the closures that went to `ServerTree` and `ServerQuit`.
  - The SynthDef keeps its Buffer number in its name. The watchdog, the parts of 1633 samples and `RPC.sendMsg('/example/scope', ...)` stay.
- `sclang/classes/Example.sc`: `*initClass` adds a `StartUp` function. It boots `Server.default`, adds `\scAppExample`, and puts the bus in `~freq` and the synth in `~synth` of `topEnvironment`, as `main.scd` did.
- `sclang/apis/example.rpc.scd`: the methods `scope` and `unscope`, with the parameters, defaults and errors of `main.scd`, on `ExampleScope`. `API.load` adds them under `example`.
- `plugin.config.ts`: `includePaths: ["sclang"]`.
- `package.json` gets the script `sclang`:
  - It runs `sclang -i rpc -u 57120 --include-path "$PWD/sclang"`, with `SCLANG_RPC_PORT`.
  - `SCLANG` overrides the path of sclang.
  - The root `npm run sclang` becomes `npm --prefix plugins/example run sclang --`, so `npm run sclang -- -l <file>` still passes its arguments.
- The comments of `src/Slider.tsx` and `src/scopeApi.ts`, and the note of the slider, `~freq drives the synth of main.scd`, name the example's classes instead.

The tests of the example:

- `test/fixtures/ExampleTestServer.sc`: with `SC_APP_TEST_SERVER_PORT`, its `*initClass` makes `Server.default` a server on that port, with no inputs and no outputs. It runs before the `StartUp` of `Example`, so the tests and the flows of run-sc-app make no sound and never take port 57110. The plan checks this order at step 4.
- `test/harness.ts` starts sclang with `--include-path` for `sclang/` and for `test/fixtures`, and sets the variable. `main()` becomes a wait for `~synth`. The rest of the harness stays.
- `test/scope.test.ts`:
  - "a new evaluation of main.scd keeps the scopes" goes.
  - "example.unscope stops the pages, and hello stops every scope" keeps only `unscope`.
  - "a scope made before the boot" quits the server first, makes the scope, then boots the server again.
  - A new test: sclang with the include path boots the server, and `~freq` is a control bus that the synth reads.

### Rust (`src-tauri`)

- `lib.rs`:
  - `setup` reads the configuration, starts the bridge and opens the window. It no longer starts sclang. The bridge must run first, because it serves the plugins folder that the page reads before the start.
  - The managed state keeps the configuration, the plugins folder and the slot of the running sclang.
  - The new async command `start_sclang(on_event: Channel<SclangEvent>)` runs one call at a time. It stops a running sclang with the grace of 5 s, inside `spawn_blocking`, then starts the new one.
  - The command answers `{ pid, includePaths, problems }`, or an error such as a busy UDP port or a missing sclang.
  - `RunEvent::Exit` still stops sclang.
  - `invoke_handler` registers the command.
- `plugins.rs`:
  - New `include_paths(dir)`: for each folder of `list` with a `manifest.json`, the folders of its `includePaths`.
  - It refuses a path that `resolve` refuses, or that is not a folder.
  - A bad manifest gives a problem that names it, and the other plugins still count. Rust reads the manifests at each start, so a rebuilt plugin counts after a reload.
- `sclang.rs`:
  - `start(path, port, include_paths, on_output, on_exit)` adds `--include-path <path>` for each folder, and pipes stdout and stderr.
  - One thread per pipe reads chunks. It sends each chunk to `on_output`, and writes it to the same stream of the app, so `tauri-dev.log` keeps the output of sclang.
  - A reader keeps reading after a send fails, for example after a reload of the window. Otherwise sclang blocks once a pipe fills.
  - A thread polls `try_wait`, so it never holds the lock that `stop` needs. At the exit it calls `on_exit` with the code. The callbacks keep this file free of Tauri, so the tests use them with a fake sclang.
- `SclangEvent`, tagged by `event`:
  - `{ event: "output", stream: "stdout" | "stderr", bytes: number[] }`;
  - `{ event: "exit", code: number | null }`.

### The page (`src/`)

- `@tauri-apps/api` 2.12.5, the same minor version as the `tauri` crate 2.12.7, published on 2026-11-16. `.npmrc` refuses anything less than 7 days old.
- New `src/sclang.ts`:
  - `startSclang()`: inside Tauri (`isTauri()`), it creates a `Channel` and invokes `start_sclang` once per page. Elsewhere it does nothing. It declines hot updates, as `connection.ts` does.
  - `outputEvents(append)`: it decodes each stream with its own `TextDecoder` in stream mode, because a chunk can split a UTF-8 character. It writes `sclang exited with code N` at the exit.
- `main.tsx` becomes a bootstrap:
  - Inside Tauri, it renders the loader and the output panel at once.
  - It awaits `startSclang()`, then imports `App`, `connection.ts` and `lsp.ts`, and renders the page.
  - So the page never greets the sclang that the start replaces.
- `App.tsx`: inside Tauri, a loader covers the editor and the plugin panel until the first `ready` status. It shows the start error, or the exit of sclang before it answered. The output panel and the status bar stay visible.
- `src/plugins/index.tsx` no longer evaluates mains. `mains.ts` and `mains.test.mjs` go. Its plugin failures also list the `problems` of the start.
- Outside Tauri, in the driver of run-sc-app, `npm run dev` or the page of a plugin alone, nothing changes: no start and no loader.

### Docs

- `docs/app.md`: the new start sequence, the loader, the output through the channel and the tee, and a reload that restarts sclang.
- `docs/plugins.md`:
  - `includePaths` in place of `main`;
  - the folder `sclang/` of the example, with `ExampleScope`, `Example` and `apis/example.rpc.scd`;
  - classes under the names rule;
  - in the page of a plugin alone, a reload leaves the old scopes running until sclang restarts, because `hello` no longer closes them.
- `docs/rpc.md`: the reset functions go, and a plugin adds its methods with `apis/<namespace>.rpc.scd` in an include path.
- `docs/architecture.md`, `docs/development.md`, `CLAUDE.md`, `README.md`, `quarks/RPC/README.md`, `packages/sclang-rpc-bridge/README.md` and `plans/roadmap.md`: every mention of `main.scd`, of the mains, and of an app that starts sclang before its window.
- The doc comment of `SclangClient.call` in `packages/sclang-rpc/src/client.ts` says "such as one that the main of a plugin adds". It becomes "such as one that a plugin adds". This is a comment, not code.
- `.claude/skills/run-sc-app/SKILL.md`:
  - The flows with the real sclang start it with `npm run sclang`, the fixture and `SC_APP_TEST_SERVER_PORT`, in place of `"main.scd".load` and the options on stdin.
  - The checks of the real app now include the loader and the output of sclang in the panel.
  - The test counts change.

## Steps

Before each build or test run, check `ps` and `memory_pressure -Q`, and time the run with `/usr/bin/time -l`, as `CLAUDE.md` asks.

1. Make the branch `feat/sclang-include-paths` from `main`, and copy this plan to `plans/sclang-include-paths.md`.
2. The quark revert, with `api.test.ts`.
3. The plugin contract and `rstack`, with their tests. Check that `output.copy` works under `rs lib`, and copies a changed file again in a watch build.
4. The example: `sclang/`, the scripts, the fixture, the harness and its tests.
   - Check that two `--include-path` flags work.
   - Check that the fixture sets `Server.default` before the `StartUp` of `Example`.
5. Rust: `plugins.rs`, `sclang.rs`, `lib.rs`, with their tests.
6. The page: the dependency, `sclang.ts` with its test, the bootstrap, the loader, and the plugins without mains.
   - Check that `isTauri` exists in 2.12.5.
   - Check that `core:default` allows the channel.
7. The docs and the skill.
8. The checks below. Then a PR.

## Verification

- `cargo test`:
  - the arguments with the include paths;
  - the bytes of stdout and stderr through the callbacks;
  - the exit code;
  - the existing stop tests;
  - `include_paths` with a good manifest, no key, a key that is not a list, `..`, an absolute path and a missing folder.
- `npm test`:
  - the decoding of a UTF-8 character split across two chunks, and of two streams apart;
  - the `includePaths` checks;
  - the copied folders and the manifest of the library.
- `npm run build` and `npm run test:sclang` pass, and no scsynth of the tests stays.
- run-sc-app smoke with the fake WebSocket and the example: 20 of 21, as on `main`.
- run-sc-app in the page of the app with the real sclang, started by `npm run sclang` with the fixture: the slider and the scope work.
- The real app with `app.sh`. It takes the focus of the desktop, so ask first.
  - The loader, then the editor.
  - The startup of sclang in the output panel.
  - The sine in the scope, and the slider.
  - Cmd+R restarts sclang: a new startup in the panel, the scope again, and nothing left of the old sclang in `ps`.
  - `tauri-dev.log` keeps the output of sclang.
  - `close` stops sclang and scsynth.

## Done

Measured on 2026-12-08, on this branch:

- `cargo test` passes 30 tests. `npm test` passes 104: 40 of `sclang-rpc`, 35 of `sclang-rpc-bridge`, 20 of the app and 9 of the example. `npm run build` passes.
- `npm run test:sclang` passes 42 tests of `sclang-rpc`, then 12 tests of the example, in 50 s, and leaves no sclang or scsynth.
- run-sc-app smoke with the fake WebSocket and the example passes 20 checks of 21, as on `main`.
- run-sc-app in the page of the app, with sclang started by `npm run sclang` and the fixtures: the slider follows `~freq`, the scope draws the sine in 22 rows of 200, and the page logs no error.
- The real app:
  - The output panel shows the startup of sclang, through the channel.
  - The slider and the scope work, and the loader is gone once sclang answers.
  - Two reloads in a row each start a new sclang, and leave one sclang and one scsynth.
  - Closing the window, and a SIGTERM of the app, each leave no sclang and no scsynth.

What changed against the text above:

- `rstack/library.ts` does not keep the copied folders through the clean of `dist/lib`. A kept folder keeps a class that left the plugin, and sclang compiles it. A test checks that an old class goes.
- The checks of the real app found three problems, which the branch fixes:
  - Rsbuild 2 compiles `import()` lazily in dev. The lazy chunk of `main.tsx` reloaded the page at its first load, so sclang started twice. `rsbuild.config.ts` turns `dev.lazyCompilation` off.
  - After a SIGTERM of the app, sclang died of SIGPIPE at its first write to the pipes of the dead app, before it quit scsynth. sclang now ignores SIGPIPE, through `pre_exec` and `libc`, which `Cargo.lock` held already. A test checks it.
  - At a reload, the new sclang found its UDP port busy. The scsynth of a sclang inherits its UDP socket, and holds the port until it quits. The command now waits for the port after the stop. A test checks the wait.
- Cmd+R does not reload the window of the app. The checks reloaded the page with a change of `src/sclang.ts`, which declines hot updates.
- When sclang starts, the class `Example` boots the server. So the test of a scope made before the boot quits the server first.

The final review of the branch found these problems, and the branch fixes them:

- A failed start connected the page to whatever held the port, such as another sclang with the RPC quark, and the loader went away. Now the page keeps the loader with the error, writes the error to the output panel, and does not connect.
- When sclang quit while its scsynth was still booting, that scsynth got no /quit. A killed sclang quits nothing either. Such a scsynth held the UDP port of sclang, so every later start failed. Now sclang runs in a process group of its own, and the app ends the rest of the group after sclang exits. In the real app, a reload during the boot and a reload of a sclang stuck in `inf.do {}` each left one sclang and one scsynth.
- The exit of sclang sometimes reached the page before its last output. Now it comes after the end of the group and of the output.
- Under `--watch`, a class that left the plugin stayed in the library, because the copy removes no file. Now the library removes such files after each build. The clean keeps the copies, so a reload never finds them missing.
- sclang got the classes of plugins that the page refuses, or that the app did not list at its start. Now it gets only the include paths of the listed plugins that the page accepts. A test checks that `SDK_VERSION` of Rust matches the one of `plugin.ts`.
- The overlap check of the include paths missed a link and another case of a name. Now it compares the real paths.
- In a sclang with `--include-path`, `Quarks.install` and `Quarks.uninstall` store those folders in `sclang_conf.yaml`. A measurement showed it. The user chose to document it.
- `app.sh` took any `sclang -i rpc` for the sclang of the app, and killed it. Now it takes the child of the app, and kills its process group.
