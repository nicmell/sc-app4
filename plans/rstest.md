# Rstest, and a greedy cut of the tests

## Context

The tests run on the test runner of Node, with its type stripping. Type stripping does not load `.tsx`, so no React component has a test. The two bugs of the number box that d64474d fixed have none, and the error boundary of `PluginSlot` has none.

The user approved three things on 2026-12-09:

1. Rstest replaces the test runner of Node, with the React guide of Rstest, with four changes to that guide.
2. A greedy cut of the tests, by the `test-audit` skill: 193 tests go to 158, and 40 tests lose assertions.
3. Five React tests, each for a bug that we fixed before.

The suite then holds 163 tests. The work goes on the branch `test/rstest`, which exists. The first commit copies this plan to `plans/rstest.md`.

Measured facts with Rstest 0.12.6, the copy inside rstack 0.9.5 of the plugin:

- `import.meta.url` and `import.meta.dirname` keep the path of the source file. The paths of the test helpers, such as `harness.ts`, work unchanged.
- `await using` works. A failing `node:assert` fails the test, so the assertions stay as they are.
- A module that a build writes during a test imports with `import(/* webpackIgnore: true */ url)`.
- By default, `sclang-rpc` loads from `dist`: the stack trace showed `packages/sclang-rpc/dist/client.js`. With `resolve.conditionNames: ["source", "..."]`, it loads `src/client.ts`. `--conditions=source` in `pool.execArgv` does not change it.
- @rstest/core 0.12.6 takes happy-dom `^20.8.3` as an optional peer. happy-dom 21 conflicts with it.
- In the `node` environment, Rstest leaves the packages of `node_modules` outside the bundle. In `happy-dom`, it bundles every package.
- `pool` is global. A project does not inherit the root configuration.

## Counts

| Suite                             | Now | After the cut | After the new tests |
| --------------------------------- | --- | ------------- | ------------------- |
| `packages/sclang-rpc/test/unit`   | 50  | 36            | 36                  |
| `packages/sclang-rpc/test/sclang` | 41  | 38            | 38                  |
| `packages/sclang-rpc-bridge/test` | 32  | 25            | 25                  |
| `src`                             | 20  | 18            | 20                  |
| `plugins/example/src`             | 8   | 7             | 10                  |
| `plugins/example/test`            | 12  | 11            | 11                  |
| `src-tauri`                       | 30  | 23            | 23                  |
| Total                             | 193 | 158           | 163                 |

## Commits

1. Record the plan in `plans/rstest.md`.
2. One commit per folder of the cut, in the order of the table, on the test runner of Node. Each message gives the counts of tests.
3. Run the tests on Rstest.
4. Replace the checks of the generated text of `library.test.ts:75` with a render of the built widget.
5. Add the React tests of `PluginSlot`.
6. Add the React tests of `Scope`.
7. Update the docs, `CLAUDE.md` and the run-sc-app skill.
8. Push the branch and open a PR.

## Part 1: the cut

For each folder:

1. Run its suite, and make sure that it passes.
2. For each duplicate, apply the break below. Make sure that the remaining test fails, then restore the code.
3. Delete, merge and trim. A trim drops the pinned assertions and keeps the rest of the test.
4. Run the suite again, make sure that it passes, and commit with the counts.

The suites: `npm test -w sclang-rpc`, `npm run test:sclang -w sclang-rpc`, `npm test -w sclang-rpc-bridge`, `node --conditions=source --test "src/**/*.test.ts"`, `npm --prefix plugins/example test`, `npm run build:packages && npm --prefix plugins/example run test:sclang`, and `cargo test` in `src-tauri`. The sclang suites need the RPC quark installed. Before `cargo test`, follow the memory rules of `CLAUDE.md`, and time the run with `/usr/bin/time -l`.

### `packages/sclang-rpc/test/unit` (50 to 36)

Delete:

- `client.test.ts:87`. Break: remove the closed check of `send` in `client.ts`, and `:118` fails.
- `codec.test.ts:10`: it pins the bytes. Break: send `,s` instead of `,b` in `encodeRequest`, and the client tests fail in `fakes.decodeRequest`.
- `guards.test.ts:120` and `:136`: their tables grow with each method of `protocol.ts`.
- `guards.test.ts:165`: `isJson` only gets the output of `JSON.parse`. `guards.test.ts:172` pins the list of the codes.
- `listeners.test.ts:6`. Break: make the remove function do nothing, and `:31` fails.
- `listeners.test.ts:51`: its one caller, `service.dispose`, stops the emits before `clear`.
- `lsp.test.ts:189`: the language client listens before `initialize`, and the quark sends nothing before it.
- `node.test.ts:83`: no caller passes an address that the socket cannot reach.
- `service.test.ts:95`: no caller reads `NOT_CONNECTED`, and the call rejects anyway.

Merge:

- `client.test.ts:192` into `:20`: one of the two calls of `:20` takes a plugin method, such as `example.scope`.
- `codec.test.ts:25` and `:31`: one loop over the sizes 0 to 7, with a multibyte character in the JSON, decoded by `decodeRequest`.
- `service.test.ts:196` into `:153`: the test moves a listener of `on` and one of `onOsc` to the new client.

Trim:

- `client.test.ts:132`: drop the listener of `unreachable`, which `:55` owns.
- `client.test.ts:149`: keep the JSON string at another address. `codec.test.ts:57` owns the bundle and the line of JSON.
- `client.test.ts:205` and `:235`: drop the message checks.
- `guards.test.ts:146`: keep `hello` with protocol 8 only.
- `lsp.test.ts:70`: drop the `serverInfo` name. `lsp.test.ts:140` and `:156`: drop the message texts.
- `node.test.ts:30`: drop the text of `unreachable` and the reason of the close.

### `packages/sclang-rpc/test/sclang` (41 to 38)

Delete:

- `rpc.test.ts:41`: no client sends a `,s` /rpc message to sclang.
- `udp.test.ts:16`. Break: drop the `ECONNREFUSED` branch of `udpTransport`, and `node.test.ts:30` fails.
- `udp.test.ts:87`: it pins a line of the post window.

Trim:

- `ide.test.ts:9` and `:37`, `lang.test.ts:75` and `:111`, `lsp.test.ts:353`, `rpc.test.ts:22`: drop the message texts.
- `lsp.test.ts:106`: drop the list of the providers, which come from the LanguageServer quark.
- `lsp.test.ts:137`: keep hover and completion. Drop signatureHelp, foldingRange and documentSymbol.
- `lsp.test.ts:190`: keep the hovers, didChange and the large document. Drop completion and signatureHelp.
- `lsp.test.ts:267`: keep `document.setCurrent`. `lang.test.ts:46` owns the environment of a document.
- `lsp.test.ts:284`: keep `initialize` and hover through `LspSession`. Drop shutdown, exit and the second `initialize`.
- `rpc.test.ts:82`: drop the timeout part, which `client.test.ts:103` owns.
- New names that state the outcome: `rpc.test.ts:22`, `:66` and `:82`.

### `packages/sclang-rpc-bridge/test` (32 to 25)

Delete:

- `bridge/bridge.test.ts:84`. Break: drop the forward of the WebSocket messages to sclang, and `:96` fails.
- `bridge/server.test.ts:80`, `rstack/bridge.test.ts:153`, and `rstack/library.test.ts:180`, `:190` and `:197`: only an error message changes.
- `rstack/bridge.test.ts:131`: it pins the import graph.

Trim:

- `bridge/bridge.test.ts:108`, `:127` and `:134`, `bridge/settings.test.ts:33`: drop the message texts.
- `bridge/server.test.ts:96`: keep exit code 2 for an unknown flag. Drop the texts, the usage and the cases of values.
- `bridge/settings.test.ts:18`: keep `wsPort: 0`. Drop the texts, the case of `:33`, and the port as a string.
- `rstack/bridge.test.ts:59`: drop the default port, which `settings.test.ts:10` owns.
- `rstack/config.test.ts:24`: keep the cases `"a b"`, `"sidebar"`, the widget that appears twice, `"."`, `".."` and the two overlaps. Drop the texts and the path.

### `src` (20 to 18)

- Delete `editor/region.test.ts:14`. Break: make `regionAt` return null, and seven tests fail.
- Delete `plugins/manifest.test.ts:48`: the server and the test both give absolute URLs.
- Trim `plugins/manifest.test.ts:19`, `:32` and `:57`: drop the message regexes.
- Trim `sclang-events.test.ts:37`: keep the codes of `onExit`, and drop the texts.

### `plugins/example` (8 to 7, and 12 to 11)

- Delete `src/scope-api.test.ts:17`: `test/scope.test.ts` checks the answers of ExampleScope with the real sclang.
- Delete `test/scope.test.ts:189`: only an error text replaces an empty scope.
- Trim `test/scope.test.ts:205`: drop the defaults, which `:128` owns.

### `src-tauri` (30 to 23)

Delete:

- `bridge.rs:406`. Break: drop the forward to sclang, and `:421` fails.
- `bridge.rs:462` `plain_http_gets_426`: nothing reads that 426. `bridge.rs:560`: only the error text of the page changes.
- `config.rs:105`: only the `tauri` script sets `SC_APP_DIR`.
- `plugins.rs:124`. Break: let `resolve` take `..`, and `bridge.rs:574` and `plugins.rs:178` fail.
- `plugins.rs:159`. Break: skip links in `ids()`, and `:284` fails.
- `sclang.rs:407`: only the message changes.

Trim:

- `bridge.rs:436` and `:469`, `config.rs:154`, `sclang.rs:393`: drop the message texts.
- `plugins.rs:178`: drop the texts and the cases of types. Make sure that each problem names its plugin.

## Part 2: Rstest

### Dependencies

Install with exact versions. `.npmrc` refuses a version less than 7 days old, also for the dependencies of a package.

- Root devDependencies: `@rstest/core` 0.12.6, `@rstest/adapter-rsbuild` 0.12.6, `happy-dom` 20.14.6, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2.
- `packages/sclang-rpc` and `packages/sclang-rpc-bridge`: `@rstest/core` 0.12.6.
- `plugins/example`: `happy-dom` 20.14.6, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2. Its rstack 0.9.5 holds Rstest 0.12.6. rstack stays at 0.9.5, because 0.10.0 came out on 2026-12-05.
- No `@testing-library/jest-dom`: the queries of Testing Library throw when an element is missing.

### Configuration

- `rstest.config.ts` at the root: `projects` holds `packages/sclang-rpc`, `packages/sclang-rpc-bridge`, and an inline project `app`. The project `app` takes `extends: withRsbuildConfig()`, which reads `rsbuild.config.ts`, with its React plugin and its `source` condition. It includes `src/**/*.test.{ts,tsx}`, with `testEnvironment: "happy-dom"`.
- `packages/sclang-rpc/rstest.config.ts`: `test/unit/**/*.test.ts`, `testTimeout: 30_000`.
- `packages/sclang-rpc/rstest.sclang.config.ts`: `test/sclang/*.test.ts`, `pool.maxWorkers: 4`, and `testTimeout: 120_000`. The default of 5 s is too short for a recompile.
- `packages/sclang-rpc-bridge/rstest.config.ts`: `test/**/*.test.ts`, `testTimeout: 30_000`, and `resolve.conditionNames: ["source", "..."]`. Without that condition, the tests run against `dist`.
- `plugins/example/rstack.config.ts`: `define.test()` with two inline projects. The project `unit` includes `src/**/*.test.{ts,tsx}` with `happy-dom`. The project `sclang` includes `test/**/*.test.ts` with `node` and `testTimeout: 120_000`. Both inherit `define.app()`. That keeps `resolve.symlinks: false`, so that `sclang-rpc/react` and the tests share one copy of React.
- Add the `rstest*.config.ts` files to the `include` of the `tsconfig.json` of each package.
- `rslint.config.ts`: remove the `no-floating-promises` override of the test files. Its exception names `node:test`, and the `test` of Rstest returns `void`.

### Scripts

- Root `test`: `rstest run && npm run build:packages && npm --prefix plugins/example test`. The tests of the plugin read the packages from `dist`, so the build comes before them, as in `test:sclang`.
- `sclang-rpc` `test`: `rstest run`. `test:sclang`: `rm -rf test/.protocol-check && rstest run -c rstest.sclang.config.ts && tsc -p test/tsconfig.protocol.json`.
- `sclang-rpc-bridge` `test`: `rstest run`.
- Plugin `test`: `rs test run --project unit`. `test:sclang`: `rs test run --project sclang`.

### Conversion of the tests

- `import { test } from "node:test"` becomes `import { test } from "@rstest/core"`. In the plugin, the import is `rstack/test`.
- `t.after(fn)` becomes `onTestFinished(fn)`. The helpers that took `t` lose it: `temporaryFolder` in `test/helpers.ts`, `fakeSclang` and `started` in `bridge/bridge.test.ts`, `server` in `bridge/server.test.ts`, `pageRoot` and `pluginRoot` in `rstack/*.test.ts`. Each one calls `onTestFinished` itself, which runs inside the test.
- `t.skip(reason)` in `rstack/config.test.ts:97` becomes `context.skip()`.
- `node:assert/strict` stays.

### Points to measure in this commit

- `rs test run` logs no line of the bridge, and leaves port 57131 free. `pluginBridge` starts the bridge only in `onAfterStartDevServer`.
- `pluginTypeCheck` from `define.app()` does not fail the build of the tests. If it does, the plugin's `define.test()` takes `extends: {}`, with `pluginReact()` and `resolve.symlinks: false` of its own.
- `bridge/bridge.test.ts:191` still sees no UDP socket after its close, inside a worker of Rstest.
- Each suite finds the same number of tests as after the cut.

## Part 3: tests with happy-dom

Each test of this part must fail on its bug first. Bring the bug back, make sure that the test fails, then restore the code. For the boxes, the bug is the code of `Scope.tsx` before d64474d.

- `rstack/library.test.ts:75`: replace the checks of the generated text and the exact list of `dist/lib`. Bug: a library with its own copy of React, a bare import of `react`, or no CSS fails in the page of the app. The test stays in the `node` environment, because happy-dom would bundle Rsbuild. Before the import of the built library, it sets the `window` and the `document` of a happy-dom `Window` as globals, and puts React in the registry of `SHARED_GLOBAL`. It renders the widget with `react-dom/server`. Then it makes sure that the HTML holds the text of `local-dep` and a class with the prefix `a__`, and that `document.head` holds the CSS. It also makes sure that `index.js`, `manifest.json` and the copy of `sclang` exist, and compares the fields of the manifest. `onTestFinished` removes the globals. `happy-dom`, `react` and `react-dom` go into the devDependencies of `sclang-rpc-bridge`.
- `src/plugins/PluginSlot.test.tsx`, test 1: a widget that throws while it renders shows its alert, and the other widgets of the slot render. Bug: one widget blanks the window. Break: render the children without `WidgetBoundary`.
- `src/plugins/PluginSlot.test.tsx`, test 2: a new render of the slot keeps the state of its widgets. Bug: without the cache of lazy components, each render remounts the widgets, and the scope closes and opens again. Break: call `lazy()` at each render.
- `plugins/example/src/Scope.test.tsx`, test 1: a widget that unmounts before `example.scope` answers sends `example.unscope` for that scope. Bug: the scope synth keeps running in sclang. Break: remove the branch `if (!alive)` of `open`.
- `plugins/example/src/Scope.test.tsx`, test 2: an empty box sends nothing, and shows the value again. Bug of d64474d: it sent 0.
- `plugins/example/src/Scope.test.tsx`, test 3: a value that sclang clamps replaces the typed text. Bug of d64474d: the box kept the typed text.

The `Scope` tests drive a fake `SclangService` through `SclangRpcProvider`. The fake drives the component, and is not the subject. Each React test file calls `afterEach(cleanup)` of Testing Library, because Rstest has no globals here.

If rslint refuses the name `PluginSlot.test.tsx` under `unicorn/filename-case`, give that rule an `ignore` pattern for the suffix `.test`.

## Part 4: docs

- `CLAUDE.md`, Commands: `npm test` and `npm run test:sclang` run Rstest. Add the Rstest configuration files to "Checks" in "Where things are".
- `docs/development.md`, Tests: the projects of the root, the plugin's `rs test run --project`, happy-dom with Testing Library, the `source` condition of `sclang-rpc-bridge`, and the build of the packages before the tests of the plugin.
- `docs/plugins.md`: the `define.test()` of the example, with the projects `unit` and `sclang`.
- `.claude/skills/run-sc-app/SKILL.md`, Test: remove the counts of tests, which went stale. Keep the times, after a new measurement.
- Project memory `build-timings`: the wall time and the max RSS of `rstest run`, `test:sclang` and `cargo test`.

## Verification

1. `npm run check` passes. The pre-commit hook runs it at each commit.
2. `npm test` passes, with 36, 25 and 20 tests in the projects of the root, and 10 in the project `unit` of the plugin.
3. `npm run test:sclang` passes, with 38 and 11 tests, and the type check of the recorded messages.
4. `cargo test` in `src-tauri` passes, with 23 tests.
5. Each break of Parts 1 and 3 failed its test before the restore. The commit messages record it.

## Done

Measured on 2026-12-09, on this branch:

- The suite holds 163 tests: 36, 25 and 20 in the projects of the root, 10 in the project `unit` of the example, 38 and 11 with sclang, and 23 in `src-tauri`.
- `npm test` passes in 3.7 s, with the build of the packages. `npm run test:sclang` passes in 47.8 s, with the type check of the recorded messages. `cargo test` passes, with 2.1 s of tests.
- `npm run check` passed at each commit.
- Each break of Parts 1 and 3 failed its test. The commit messages record each one.
- `npm audit` gives 48 advisories at the root, as on `main`, and none in the example.

What changed against the text above:

- happy-dom is 21.0.4, not 20.14.6. npm audit flagged 20.14.6 high twice, and only 21.0.4 fixes both. An override in the root and in the example replaces the peer range of `@rstest/core`.
- The second test of `PluginSlot` named the wrong bug. React 19 reconciles a new `lazy()` by the type that it resolves to, so a widget keeps its state without the cache. A test of the state passed with the cache removed. Without the cache, the widget hides behind the fallback of Suspense until the new `lazy()` resolves. The test now looks for the widget on screen, and the comment of the cache lost its wrong reason.
- The test of the built library imports a copy of `dist/lib` from a folder of its own. From `dist/lib`, Node resolved the bare import of `local-dep` through the `node_modules` of the plugin, so the test passed with `autoExternal` on.
- Without the externals, the build of the library fails, because the fixture has no React to bundle. The test fails at the build, not at the render.
- `rstack/config.test.ts:97` dropped its message regexes too.
- The sessions of the renamed tests of `rpc.test.ts` and `lsp.test.ts` take the new names, which name the files of `.protocol-check`.
