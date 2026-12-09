# Plan: the final review of sclang-rpc-bridge, in three PRs

## Context

On 2026-12-06, after PR #26, the user asked for a final review of `packages/sclang-rpc-bridge`. They accepted my order: first the bugs, then a reorganization with no change of behavior, then the helpers of the tests. Point 9 of the review, a shared `serve()`, stays out. Point 13, the `source` condition in `build.ts`, stays as it is.

While I planned, I found two parts of the review that were wrong:

- Point 1 named the wrong mechanism. `connectUdp` of `sclang-rpc/node` ignores the error that the callback of `dgram.connect` receives, and resolves with a socket that is not connected. `udpTransport` then throws `ERR_SOCKET_DGRAM_NOT_CONNECTED` in the callback of `handleUpgrade`, so a `try` around the `await` does not catch it. Measured: the callback gets `ENOTFOUND` for `nohost.invalid`, and `EINVAL` for `::1`. The README of `sclang-rpc` documents `connectUdp` for direct use, so the fix starts there.
- Point 7 was wrong: the default `dist/frontend` of `pluginSclangRpc` is not redundant. Without it, a direct `rsbuild build` writes to `dist`. Rsbuild empties that folder first (`cleanDistPath: 'auto'`), so the build deletes `dist/lib`, which the dev app reads through its link. Part B keeps the default.

Other facts that the plan relies on:

- When it starts, the Rust bridge resolves the address of sclang, and fails with `<address> has no IPv4 address`. A client whose UDP socket does not open gets 1011, with `cannot open a UDP socket: <error>`.
- Rslib gives Rsbuild only `plugins`, `dev` and `server` at the top level. The `output` of a library goes to its environment, which wins. So when `pluginSclangRpc` runs in `lib`, it cannot move the library or change its class names.
- `createRslib` can load the `.env` files, with `loadEnv`. The page loads them, and `lib` does not.
- On macOS, a UDP connect succeeds for every IPv4 address that I tried. Port 0 fails at once, with `ERR_SOCKET_BAD_PORT`. So the test of 1011 needs the `{ host, port }` options of `startBridge`, which stay.
- Rsbuild does not dedupe plugins by name, so a second `pluginReact` applies twice.

## Workflow

- One branch and one PR per part, each from `main` after the merge of the part before. I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- Before each compile or build, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app, I read which processes listen on 1420, 1430, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`, which `TODO.md` describes. "The smoke test passes" means every other check.
- Before the PRs of parts A and B, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Part C changes only tests, so I review it myself. Each PR merges with `gh pr merge --merge`.

## Part A: the bugs, branch `fix/bridge-errors`

### Step A0: the plan

One commit: this plan, as `plans/bridge-review.md`.

### Step A1: a sclang that cannot be reached

- `packages/sclang-rpc/src/node.ts`: `connectUdp` rejects with the error of the connect callback, and closes its socket.
- `packages/sclang-rpc-bridge/src/bridge.ts`:
  - Before it listens, `startBridge` resolves the host of sclang once, with `lookup` of `node:dns/promises` and `family: 4`.
  - An address of another family throws `<host> has no IPv4 address`, as in Rust. A host that does not resolve throws the error of `lookup`.
  - Each client connects its UDP socket to that address. If `connectUdp` fails, the bridge completes the upgrade, then closes the client with 1011 and `cannot open a UDP socket: <message>`.
  - The reason is cut to 123 bytes of UTF-8, because `ws` throws on a longer one.
- Tests:
  - `packages/sclang-rpc/test/unit/node.test.ts`: `connectUdp` to `::1` rejects with `EINVAL`.
  - `bridge.test.ts`: `startBridge` with the host `::1` rejects with `has no IPv4 address`.
  - `bridge.test.ts`: with sclang on port 0, a client gets 1011, and the bridge then answers plain HTTP with 426.
- Docs: `docs/bridge.md` gets both rules, which the Rust bridge follows already. The doc comment of `connectUdp` names its rejection.

### Step A2: `lib` builds with the `rsbuild.config.ts` of the plugin

- New `src/page.ts`:
  - `loadPageConfig(root, command)` sets `NODE_ENV` as now, and loads the `rsbuild.config.ts` of the plugin.
  - `createPluginRsbuild` moves here from `dev.ts`, and uses it.
  - `dev.ts`, `build.ts` and `library.ts` import from `page.ts`, so `build` no longer imports `dev`. This is point 5 of the review, done here because `lib` needs the loader too.
- `src/library.ts`:
  - It takes `plugins`, `resolve`, `source` without `entry`, `tools` and `output.cssModules` from that file.
  - `mergeRslibConfig` puts the configuration of `lib` over them, so its externals, its folder and its class names win.
  - It stops adding its own `pluginReact`, because the file of the plugin holds it, for `dev` and `build`.
  - `createRslib` gets `loadEnv: true`, so the library reads the `.env` files of production, as the page does.
- `package.json`: `@rsbuild/plugin-react` moves to the devDependencies, for the tests.
- `test/library.test.ts`:
  - The plugin of the tests gets an `rsbuild.config.mjs` with `pluginReact`, imported from the path that `import.meta.resolve` gives.
  - A new test: the library holds the value of a `source.define` of that file, and of a variable of `.env.production`.
- Docs:
  - The library in `docs/plugins.md`.
  - `lib` and the list of the modules in the README of the package.
  - Under `--watch`, a change of `rsbuild.config.ts` also needs a new start.

### Step A3: one way to report an error in the CLI

- `src/cli.ts`: the branches of the commands go into `run(command)`. One `try` around it prints the message of an error, with no stack, and exits with 1, for every command. The `try` of `build` and of `lib` go.
- `test/cli.test.ts`: `bridge` on a port that another server holds exits with 1. Its stderr names `EADDRINUSE`, and holds no line of a stack.

### Step A4: the shape of a widget

- `src/definition.ts`: `checkPlugin` checks that each widget is an object with `id`, `title` and `component` as strings. If the configuration holds `main`, it also checks that `main` is a string.
- Each of these problems names `plugin.config.ts`, instead of a `TypeError` of `path.resolve`.
- `test/definition.test.ts`: a widget without `component`, and a `main` that is not a string.
- Docs: the list of the problems in `docs/plugins.md`.

### Checks of part A

- `npm test` and `npm run build` pass.
- After `npm run build`, `plugins/example/dist` holds `frontend`, `server` and `lib`, and `dist/lib` holds only `index.js` and `manifest.json`.
- By hand, `sclang-rpc-bridge bridge` with `bridge.sclang` set to `nohost.invalid:57120` prints one line and exits with 1.
- The smoke test passes.
- The flow "Plugins in the page of the app, with the real sclang" loads the new library through the Node bridge. It shows `freq440 Hz`, then `220 Hz`.
- The flow "The built page with its server" shows `freq440 Hz`, then `freq220 Hz`.
- Then the reviewer, the fixes, and the PR "The bugs of sclang-rpc-bridge: a sclang that cannot be reached, lib without the `rsbuild.config.ts`, and the errors of the CLI".

### After the review of part A

The implementation differs from the steps above in two points:

- `startBridge` takes the first IPv4 address among all the addresses of the host, as the Rust bridge does. It does not use `family: 4`.
- The reason of 1011 is not cut. It holds only the name of a syscall, its error, an IPv4 address and a port, so it stays under 123 bytes.

The reviewer found these problems, and the branch fixes each one:

- The Node bridge had no listener of the errors of a client. A frame that `ws` refuses, such as one over its `maxPayload`, ended the process.
- An upgrade that `ws` refuses left the UDP socket of its client open.
- `lib` took `source.preEntry` and `tools.htmlPlugin` of the page. It also ran the page plugin of `pluginSclangRpc`, which defined `SCLANG_RPC_URL` in the library. That plugin now changes nothing in a build of Rslib.
- A plugin without `rsbuild.config.ts` built a library that needed a global `React`. `dev`, `build` and `lib` now fail without that file.
- No Rust test checked the two new rules of `docs/bridge.md`. Two Rust tests now do.

## Part B: the modules, branch `refactor/bridge-modules`

No behavior changes. The modules after part B:

| Module                                                                  | What it holds                                                                                                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings.ts`                                                           | `Settings`, `DEFAULT_SETTINGS`, `resolveSettings` and `parseAddress`, with no Node imports                                                  |
| `config.ts`, new                                                        | `PLUGIN_CONFIG`, the rule of the id, `Plugin`, `checkPlugin`, the new `loadPlugin(root)`, `readSettings`, `settingsOf` and `localIdentName` |
| `definition.ts`                                                         | only the generated module: `GENERATED` and `writeDefinition`                                                                                |
| `page.ts`, from part A                                                  | `loadPageConfig` and `createPluginRsbuild`                                                                                                  |
| `dev.ts`, `build.ts`, `library.ts`, `sclang.ts`, `cli.ts`, `command.ts` | the commands                                                                                                                                |
| `bridge.ts`, `plugin.ts`, `rsbuild.ts`                                  | the public exports, as now                                                                                                                  |

### Step B1: the move

- `config.ts` takes the parts of `settings.ts` and `definition.ts` that the table names.
- `loadPlugin(root)` replaces the two copies of `existsSync`, `loadConfig` and `checkPlugin` in `build.ts` and `library.ts`. `readSettings` stays apart, because a folder without `plugin.config.ts` gets the defaults there.
- `parseAddress` throws on an address that is not valid, instead of returning undefined. `resolveSettings`, `cli.ts`, `dev.ts`, `build.ts` and `sclang.ts` call it, and the four `!` go.

### Step B2: the tests follow the modules

- New `test/config.test.ts` gets these tests:
  - the checks of `plugin.config.ts`, from `definition.test.ts`.
  - `readSettings` and the old key, from `settings.test.ts`.
  - the missing `plugin.config.ts`, from `library.test.ts`.
- `definition.test.ts` keeps the generated module. `settings.test.ts` keeps `resolveSettings` and `parseAddress`.

### Step B3: docs

The list of the modules in the README of the package.

### Checks of part B

- `npm test` and `npm run build` pass, with as many tests as before.
- The smoke test passes.
- These flows show their values:
  - "Plugin in the browser", for `dev`.
  - "Plugins in the page of the app, with the real sclang", for `lib`.
  - "The built page with its server", for `build`.
- Then the reviewer, the fixes, and the PR "The modules of sclang-rpc-bridge: `config.ts`, and one owner for each rule".

## Part C: the helpers of the tests, branch `test/bridge-helpers`

- New `test/helpers.ts`:
  - `tempDir(t, name)`: a folder `sclang-rpc-bridge-<name>-` in the temporary folder of the system, which `t.after` removes.
  - `writeFiles(dir, files)`, `freePort()`, `waitFor(check, timeout)`, which takes a check that can be async, and `sleep(ms)`.
  - The fixture `slider` and `pluginConfig(more)`, which `config.test.ts` and `rsbuild.test.ts` share.
- Every test file takes them, and every `mkdtempSync` of the tests goes through `tempDir`. `connection.test.ts` keeps its UDP helpers, which only it uses.

Checks of part C:

- `npm test` passes, with as many tests as before.
- The folders `sclang-rpc-*` in `$TMPDIR` are the same before and after a run of `npm test`.
- Then the PR "The helpers of the tests of sclang-rpc-bridge" and the merge.
- Last, I remove the JS and TS build outputs. I also list the folders that the old tests left in `$TMPDIR`, and remove them.

## Verification

- Part A: the new tests of `connectUdp`, of the bridge, of `lib`, of the CLI and of the checks. Then the build of the example, the smoke test and the two flows of the Node bridge.
- Part B: the same tests and flows after the move, with the flow of `dev` too.
- Part C: the same tests, and no folder left in `$TMPDIR`.
