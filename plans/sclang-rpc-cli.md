# Plan: the CLI sclang-rpc-cli

## Context

On 2026-12-10 the user asked for a new workspace, `sclang-rpc-cli`. It is a CLI with three commands, `dev`, `build` and `lib`. It builds a plugin with the Rsbuild plugins that `sclang-rpc-bridge` holds now, and adds them itself. A plugin calls `sclang-rpc-cli <command>` from its `package.json`. It keeps `rsbuild.config.ts`, `rslib.config.ts` and `rstest.config.ts` in their default places, and the options of its bridge in `bridge.config.json`. The CLI replaces the Rstack CLI in the plugins, which decision 9 of `plans/roadmap.md` brought on 2026-12-08.

The CLI uses the JavaScript API of Rsbuild and Rslib, as the user asked, not their `runCLI`. The user accepted these decisions:

- The contract, `src/plugin.ts`, moves to the CLI as `sclang-rpc-cli/plugin`. `sclang-rpc-bridge` keeps only the bridge.
- `@rsbuild/core` and `@rslib/core` are peer dependencies of the CLI. `rstack` leaves the example.
- Without `bridge.config.json`, the bridge takes its defaults: sclang at `127.0.0.1:57120`, and the WebSocket on 57131.
- The CLI has no `test` command. The `rstest.config.ts` of a plugin extends its `rsbuild.config.ts` with `withRsbuildConfig()`. So the tests get no `SCLANG_RPC_URL`, and no test needs it now.
- `bridge.config.json` refuses a key that the bridge does not know.
- `pluginBridge` and `pluginLibrary` lose the checks of their caller, which refused a plugin in the wrong configuration. The CLI gives `output.target: "web"` to the library.
- `rsbuild preview` replaces `rs preview`, because a preview runs no bridge.

Read on 2026-12-10 in the code of Rsbuild 2.3.5, Rslib 1.1.0 and `rstack` 0.9.5:

- `createRsbuild` takes as `config` the result of `loadConfig`: the content, the path of the file and the files that it imports. It also takes `restart`, a function that restarts the dev server. With both, a change of `rsbuild.config.ts` restarts the server without `runCLI`. The old CLI did this in `src/dev.ts`, at `2a0d345^`.
- The `loadConfig` of Rsbuild loads the file with `fresh: true`, past the module cache. So a restart reads the new file.
- `dev.watchFiles` with `type: "restart"` adds `bridge.config.json` to the files of the restart.
- `createRslib` takes the same `config` and `restart`. `lib` is optional in the configuration of Rslib.
- The CLI of Rsbuild sets `NODE_ENV` before it loads the configuration: `development` for `dev`, `production` for `build`. The CLI of Rslib sets `production`. The review of phase 3 found the same rule.
- `@rstest/adapter-rsbuild` gives `withRsbuildConfig()`, which the root `rstest.config.ts` already uses for the app.
- A Yarn script runs a bin through Node (`docs/development.md`). So the bin needs no executable bit.

## The CLI after this branch

```
sclang-rpc-cli dev            the page alone on the dev server, and the bridge of bridge.config.json
sclang-rpc-cli build          the page alone, as static files, in the folder that rsbuild.config.ts names
sclang-rpc-cli lib [--watch]  the library for the app in dist/lib, and again at each change with --watch
```

- Each command works in the current folder, the root of the plugin. `dev` and `build` load `rsbuild.config.ts` with the `loadConfig` of Rsbuild. `lib` loads `rslib.config.ts` with the `loadConfig` of Rslib. If the file is missing, the command stops with its path.
- `dev` and `build` read `bridge.config.json`, `{ "sclang": "host:port", "wsPort": 57131 }`. Both keys are optional. `resolveSettings` of the bridge checks the values. An unknown key, or a value that is not valid, stops the command with the path of the file.
- Before `loadConfig`, `NODE_ENV` becomes `development` for `dev`, and `production` for `build` and `lib`, unless it is set.
- `dev` calls `createRsbuild` with the loaded configuration, `bridge.config.json` in `dev.watchFiles`, `loadEnv: true` and `restart`. It adds `pluginBridge` with the configuration of the bridge, then starts the dev server. A change of `rsbuild.config.ts`, of a file that it imports, or of `bridge.config.json` restarts the server and its bridge. `startDev` returns a `close` that closes the server that runs now, also after a restart.
- `build` creates the same Rsbuild, without `restart`, and builds once. It starts no bridge. The page gets `SCLANG_RPC_URL` from `wsPort`.
- `lib` calls `createRslib` with `output.target: "web"` under the loaded configuration, `pluginLibrary()` after its plugins, and `loadEnv: true`. Then it builds, and watches under `--watch`. A change of `rslib.config.ts` or `plugin.config.ts` needs a new start, as under `rs lib --watch` now.
- `--help` prints the usage. A missing or unknown command, or an unknown flag, prints the usage to stderr and exits with 2. An error prints one line and exits with 1.
- SIGINT and SIGTERM close the dev server and its bridge, or the watch build, then end the process.

The Rsbuild plugins:

- `pluginBridge(settings)` takes the configuration of the bridge after its check. It defines `SCLANG_RPC_URL`, starts the bridge once the dev server listens, and closes it with the server, as now. Its check of Rslib goes.
- `pluginLibrary()` works as now, and its check of the caller goes. Its check of `output.target` stays: it now catches an `rslib.config.ts` that sets another target over the default of the CLI. Its error names that file.
- Their names become `sclang-rpc-cli:bridge` and `sclang-rpc-cli:lib`. The generated module goes to `node_modules/.cache/sclang-rpc-cli/plugin.js`.

## The packages after this branch

`packages/sclang-rpc-cli`, new:

```
bin/sclang-rpc-cli.js      the bin: one import of dist/cli.js
src/cli.ts                 the commands, their flags, the exit codes and the signals
src/page.ts                startDev(root) and buildPage(root), for dev and build
src/library.ts             buildLibrary(root, { watch }), for lib
src/bridge-config.ts       readBridgeConfig(root): bridge.config.json after its checks
src/plugin.ts              the contract, sclang-rpc-cli/plugin (moved)
src/rsbuild/bridge.ts      pluginBridge (moved from src/rstack/)
src/rsbuild/library.ts     pluginLibrary (moved)
src/rsbuild/config.ts      loadPlugin and checkPlugin of plugin.config.ts (moved)
src/rsbuild/definition.ts  writeDefinition, the generated module ./plugin (moved)
client.d.ts                SCLANG_RPC_URL, sclang-rpc-cli/client (moved)
```

- `package.json`: the bin `sclang-rpc-cli`, the exports `./plugin` and `./client`, and `files` `bin`, `dist` and `client.d.ts`. It depends on `sclang-rpc` and `sclang-rpc-bridge`. Its peers are `@rsbuild/core ^2.0.0`, `@rslib/core ^1.0.0`, and `react ^19.0.0` for the types of the contract. Its devDependencies take the versions of the root.
- The bin is a committed file, because `dist` exists only after `yarn build:packages`. A plugin runs the package from `dist`, as it loads `sclang-rpc-bridge/rstack` now.
- `tsconfig.json`, `tsconfig.build.json`, `rslib.config.ts` and `rstest.config.ts` follow those of the bridge, with the condition `source` first.

`packages/sclang-rpc-bridge`, only the bridge:

- `src/bridge/index.ts`, new, is the export `.`. It gives `startBridge`, `resolveSettings`, `parseAddress`, `DEFAULT_SETTINGS` and `logBridge`, with their types, because the CLI imports them from another package now.
- `src/bridge/` and `test/bridge/` stay. `test/helpers.ts` keeps the helpers of the bridge.
- `package.json` loses `./rstack`, `./plugin` and `./client`, its peers, and React, `@rsbuild/core`, `@rsbuild/plugin-react` and happy-dom.

## The example after this branch

- `rsbuild.config.ts` holds the content of `define.app()` without `pluginBridge`: `pluginReact()`, `pluginTypeCheck()`, the template, the tsconfig, port 3001, `dist/frontend`, and `resolve.symlinks: false` with its comment.
- `rslib.config.ts` holds `pluginReact()` and the tsconfig of the app.
- `rstest.config.ts` holds the projects `unit` and `sclang`, each with `extends: withRsbuildConfig()`, as `rs test` gives them now.
- `bridge.config.json` holds `{ "sclang": "127.0.0.1:57120", "wsPort": 57131 }`.
- `rstack.config.ts` goes.
- `package.json`:
  - Scripts: `dev`, `build` and `lib` run `sclang-rpc-cli dev`, `build` and `lib`. `test` and `test:sclang` run `rstest run --project unit` and `--project sclang`.
  - devDependencies: `sclang-rpc-cli`, as a `portal:`, replaces `rstack` and `sclang-rpc-bridge`. `@rslib/core` 1.1.0, `@rstest/core` 0.12.6 and `@rstest/adapter-rsbuild` 0.12.6 join, at the versions of the root.
  - resolutions: `sclang-rpc-bridge` joins as a `portal:`, because the CLI depends on it with `workspace:*`.
- `plugin.config.ts` and `src/env.d.ts` take `sclang-rpc-cli/plugin` and `sclang-rpc-cli/client`. The five test files import from `@rstest/core`, not from `rstack/test`.

## Outside the packages

- The root `package.json`: the workspace, its `check` in `build` and `check`, and its `build` after the bridge in `build:packages`. The devDependency `sclang-rpc-cli` replaces `sclang-rpc-bridge`, for the contract in the app. If `yarn install` warns that the root does not give `@rslib/core`, a peer of the CLI, the root lists it.
- The root `rstest.config.ts`: the project `packages/sclang-rpc-cli`.
- `rslint.config.ts`: the CLI in `nodeFiles` and in `pathGroupOverrides`, and its `src/cli.ts` with the programs of the command line.
- The app: `src/plugins/` imports from `sclang-rpc-cli/plugin`.
- `src-tauri/src/plugins.rs`: the path of the contract, in its test and in the comment of `SDK_VERSION`.
- `scripts/dev-tauri.ts`: only its comment on the processes under `yarn`.
- `.claude/skills/run-sc-app/app.sh`: the `pkill -f` pattern of the watch build.

## Tests

Each new or changed test names its bug. The moved tests keep theirs.

`test/page.test.ts`, from `test/rstack/bridge.test.ts`. It runs `startDev` and `buildPage` on a temporary plugin with `rsbuild.config.mjs`, `bridge.config.json` and `src/index.js`:

- Changed: "the built page holds `SCLANG_RPC_URL`, the URL of the bridge at the `wsPort` of `bridge.config.json`". Bug: the CLI does not read the file. It replaces the test of `getNormalizedConfig()`, which needs the Rsbuild instance.
- Moved: the bridge listens while the dev server runs, and its port is free after the close. A dev server that fails before it listens starts no bridge. A port of the bridge in use stops the start. A build starts no bridge.
- New: "a change of `wsPort` in `bridge.config.json` restarts the dev server, with the bridge on the new port and the old port free". Bug: the CLI reads the file only once.
- New: "a change of `rsbuild.config.ts` restarts the dev server on its new port". Bug: the restart reuses the configuration that the first start loaded. The plan first named another bug, a CLI that gives Rsbuild only the content of the file. Step 2 measured that it is not a bug: `loadConfig` keeps the path of the file in `content._privateMeta`, which Rsbuild watches.
- New: "a plugin without `rsbuild.config.ts` stops the command". Bug: the command runs on the defaults of Rsbuild, and the page fails later, far from the cause.

`test/library.test.ts`, from `test/rstack/library.test.ts`. It runs `buildLibrary` on a temporary plugin. Its `rslib.config.mjs` imports `pluginReact` by its URL, because the temporary folder has no `node_modules` for it:

- Moved: the seven tests. If the CLI loses its default target, the first one also fails, because it sets no `output.target`.
- Changed: "an `rslib.config.ts` that sets a target other than web fails, instead of a library without its CSS". The bug stays, but the target now comes from the file of the plugin.

`test/bridge-config.test.ts`, new. `readBridgeConfig` parses a file, so it gets its own tests:

- "an unknown key of `bridge.config.json`, such as `wsport`, is an error". Bug: a typo silently gives the default port.
- "a plugin without `bridge.config.json` gets the default configuration of the bridge". Bug: `dev` and `build` fail without the file.

`test/cli.test.ts`, new:

- "an unknown command prints the usage and exits with 2". Bug: a typo of a command does nothing, or ends with a stack trace. It runs `node --conditions=source src/cli.ts`.

`test/rsbuild/config.test.ts`: the three tests of `checkPlugin`, moved.

## Workflow

- Branch `feat/sclang-rpc-cli`, from `main`, in a worktree: `git worktree add <scratchpad>/sclang-rpc-cli -b feat/sclang-rpc-cli main`. Two Claude processes have their folder in the checkout, so I do not switch its branch. The worktree needs `yarn install --immutable`, `yarn --cwd plugins/example install --immutable` and `yarn build:packages` before the first commit.
- I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit, which the hook checks with `yarn check`. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- A test comes before the code that it covers: in step 2, the tests come first, and fail.
- Before each build, test run or cargo run, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`. The clippy of the hook runs with `CARGO_TARGET_DIR=/Users/nick/Projects/sc-app4/src-tauri/target`.
- Before a flow with real ports, I read which processes listen on 1420, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- I commit before the end of each sitting, because the scratchpad can be emptied overnight.
- The smoke check `status bar shows a gone sclang` fails on `main` too, as `TODO.md` says. "The smoke test passes" means every other check.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Then I push and open the PR, and I stop: you merge it.

## Step 0: the plans

- This plan, as `plans/sclang-rpc-cli.md`.
- `plans/roadmap.md`: decision 10, taken by the user on 2026-12-10. The target and its diagram follow the commands of the CLI. A section for this branch goes before phase 4.

## Step 1: the move, without a change of behavior

- The new package: its `package.json`, its tsconfigs, `rslib.config.ts`, `rstest.config.ts`, and a README with the sections that move.
- With `git mv`: `src/rstack/` to `src/rsbuild/`, `src/plugin.ts`, `client.d.ts`, and `test/rstack/` to `test/rsbuild/`. The helpers of the plugins move to a `test/helpers.ts` of the CLI, with copies of `freePort`, `statusAt` and `waitFor`.
- The moved files import the bridge from `sclang-rpc-bridge`, through its new `src/bridge/index.ts`.
- The CLI keeps the export `./rstack` until step 3, because the example still runs `rs`.
- The bridge, the root, the app, `plugins.rs` and the example follow, as above. The example only changes its imports, and takes the CLI as a `portal:` instead of the bridge. `yarn install` updates both lockfiles.

Checks: `yarn test`, `yarn build`, and `cargo test` in `src-tauri`. `git show --stat` shows the moves as renames.

## Step 2: the commands of the CLI

- The tests above come first, and fail.
- `src/bridge-config.ts`, `src/page.ts`, `src/library.ts`, `src/cli.ts` and `bin/sclang-rpc-cli.js`. `pluginBridge` takes the configuration of the bridge. Both plugins lose the check of their caller, and take their new names.
- `package.json`: `bin` and `files`.

Checks:

- `yarn workspace sclang-rpc-cli check`, `test` and `build`.
- If Rsbuild does not close the old dev server before it calls `restart`, the restart tests fail with `EADDRINUSE`. Then `restart` closes the old server first.

## Step 3: the example on the CLI

- Before the switch, I save the `dist/frontend` and `dist/lib` of `rs build` and `rs lib` in the scratchpad.
- The example, as above. `yarn --cwd plugins/example install` updates its lock, and `rstack` and its dependencies leave it.
- The CLI loses the export `./rstack` and `src/rsbuild/index.ts`.
- `scripts/dev-tauri.ts` and `app.sh`, as above. I read the command line of the watch build with `ps` before I change the pattern.

Checks:

- `sclang-rpc-cli build` and `lib` give the same list of files as the saved ones, and the same `manifest.json`.
- `yarn build` and `yarn test` at the root, then `yarn test:sclang` with the quark installed.
- Under `yarn dev:plugin`: the bridge answers 426 on 57131. A change of `wsPort` in `bridge.config.json` restarts the server, with the bridge on the new port and the old port free. With 57131 held, the start stops with `EADDRINUSE`. SIGINT frees 3001 and 57131.
- `yarn dev:tauri` alone links `appdir/plugins/example`, builds the library once, then watches it. A change of `src/Freq.tsx` builds it again, and `app.sh stop` ends the watch build.

## Step 4: the docs and the skill

- The README of the CLI: the commands, the three files and `bridge.config.json`, the restart, the library, and the scripts of the package. The README of the bridge: the bridge and its export `.`.
- `docs/plugins.md`: the packages, `plugin.config.ts`, the library, "The page alone" with `rsbuild preview`, and "Write a plugin", after the new example.
- `docs/development.md`, `docs/architecture.md`, the line on the CLI in `packages/sclang-rpc/README.md`, and `CLAUDE.md`.
- `.claude/skills/run-sc-app/SKILL.md`: the commands of the flows, the preview and the counts of the tests.

Checks, in the flows of run-sc-app with the real sclang:

- the smoke test,
- "Plugin in the browser",
- "Plugins in the page of the app, with the real sclang",
- "The built page", with `rsbuild preview` and the bridge alone.

## Step 5: review and PR

- `nick-rules:reviewer` reviews the branch, code and comments. The fixes take one commit.
- I push, open the PR, and stop for your merge.

## Verification, in short

- Unit tests: `yarn test` at the root runs the tests of the CLI, with the new ones, and the unit tests of the example under Rstest.
- Builds: `yarn build` at the root runs the checks, the packages, `sclang-rpc-cli build` and `lib` of the example, and the app.
- sclang: `yarn test:sclang`, with the quark from `yarn quark:install`.
- Behavior: `yarn dev:plugin` with its restart and its `EADDRINUSE`, `lib --watch` under `yarn dev:tauri`, and the flows of run-sc-app.

## Done

Measured on 2026-12-10, on this branch:

- `yarn test` passes 98 tests at the root, 23 of them of `sclang-rpc-cli`, then 11 of the example under plain Rstest. `yarn test:sclang` passes 38 tests of `sclang-rpc`, then 13 of the example. `yarn build` and `cargo test` pass.
- `sclang-rpc-cli build` and `lib` give the files of `rs build` and `rs lib`. They are the same up to the module ids, because the CLI runs the Rsbuild of the root of sc-app.
- The flows of run-sc-app pass with the real sclang. The smoke test with the plugins folder passes its 27 checks.

What changed against the text above:

- With only `src/bridge/` left in `sclang-rpc-bridge`, Rslib put the JavaScript in `dist/` and the types in `dist/bridge/`. `outBase: "./src"` keeps both in `dist/bridge/`.
- A restart that fails leaves the dev server closed, but the process keeps running. The next valid change of the file starts the server again.
- The review found three problems, and one commit fixes them:
  - `loadConfig` ran before `createRsbuild` and `createRslib` loaded the `.env` files. The CLI now gives them a function, so the configuration files read the values of `.env`, as under the CLIs of Rsbuild and Rslib.
  - `loadConfig` gave a function-style `rslib.config.ts` the command `lib`, from `process.argv`. The CLI now gives `build`, as the CLI of Rslib does.
  - The docs said that the plugin chooses the versions of Rsbuild and Rslib. Through the `portal:` link of the example, Node resolves them from the root of sc-app.
- After the review, the user asked for one module of the commands. `src/page.ts` and `src/library.ts` became `src/commands.ts`, where one function loads the configuration files as the CLIs of Rsbuild and Rslib do. `src/rsbuild/config.ts` became `src/plugin-config.ts`, next to `src/bridge-config.ts`. `LIBRARY_TARGET` of `src/rsbuild/library.ts` holds the target `web`, for the default of the CLI and the check of `pluginLibrary`.
- The two tests of the restart wrote their file once, right after the start. The dev server starts its watcher without waiting for it, so under load the watcher missed the write. The tests now write the file again each second, until the restart comes.

## After the review: the command sclang, and sclang from the PATH

### Context

On 2026-12-10 the user asked for a command `sclang` in the CLI. It starts sclang with the include paths of `plugin.config.ts`, so the `sclang` script of a plugin names no include path. The user also asked to take the executable of sclang from the PATH, wherever it can be done. Until now, the programs name its path in the bundle of SuperCollider.app.

The user accepted the alternatives of my analysis:

- A program calls `sclang` by name: `${SCLANG:-sclang}` in a shell, `process.env["SCLANG"] ?? "sclang"` in Node. The shell and `spawn` search the PATH as `$(which sclang)` does, and an error then names `sclang` instead of an empty command.
- No fallback to the bundle. Without sclang on the PATH and without `SCLANG`, a program stops with an error that names both fixes.
- The app keeps `sclangPath` in `config.json`, with its default in the bundle. Launched from the Finder, it gets the PATH of launchd, `/usr/bin:/bin:/usr/sbin:/sbin`. A lookup in the PATH then fails in a release build, and works under `yarn tauri dev`.
- The command takes only the port of the address `sclang` of `bridge.config.json`, because it starts sclang on this machine.
- The work goes into PR #54, on the branch `feat/sclang-rpc-cli`.

Read on 2026-12-10:

- On this Mac, `which sclang` gives `~/.bin/sclang`, a script that runs `cd /Applications/SuperCollider.app/Contents/MacOS`, then `exec ./sclang "$@"`. SuperCollider.app puts nothing on the PATH, so a new machine needs that step, and the docs say so.
- The old CLI had the same command: `runSclang` in `src/sclang.ts` at `2a0d345^`. It ran `-i rpc -u <port>` with `SCLANG_RPC_PORT` and stdio inherited, passed the signals on, and exited with the code of sclang.
- The RPC quark starts on `SCLANG_RPC_PORT` (`quarks/RPC/classes/RPC.sc:20`).
- The flows of run-sc-app run `yarn sclang --include-path …/test/fixtures`. So the command gives sclang the arguments after `sclang` as they are.
- `plugins/example/test/harness.ts` starts sclang in the root of the example. The wrapper `~/.bin/sclang` moves sclang to the folder of the bundle. `yarn test:sclang` shows whether a test depends on that folder.

### The command sclang

```
sclang-rpc-cli sclang [args]   sclang -i rpc in this terminal, on the UDP port of bridge.config.json,
                               with the include paths of plugin.config.ts, then args
```

- A new module, `src/sclang.ts`, holds `runSclang(root, args)`:
  - `loadPlugin` of `src/plugin-config.ts` gives the include paths, after their checks. `readBridgeConfig` gives the address of sclang, and `parseAddress` of `sclang-rpc-bridge` its port.
  - It runs `process.env["SCLANG"] ?? "sclang"` with `-i rpc -u <port>`, a `--include-path <root>/<folder>` for each include path, then `args`. It sets `SCLANG_RPC_PORT`, and sclang inherits the terminal.
  - It resolves with the exit code of sclang.
  - If sclang does not start, such as without sclang on the PATH, it rejects with `cannot run sclang: <error>. Put sclang on the PATH, or set SCLANG to its path.` The CLI then exits with 1.
- Signals: a Ctrl-C reaches sclang from the terminal itself, because sclang is in the process group of the terminal. A SIGTERM to the command goes on to sclang. The command waits for sclang, and exits with its code. Before I fix the handlers, I measure both cases with the real sclang, and whether sclang quits its scsynth.
- `src/cli.ts`: `sclang` takes every argument after it as it is, before `parseArgs`, because `parseArgs` refuses a flag of sclang. The usage gets the line of `sclang`.
- `plugins/example/package.json`: `"sclang": "sclang-rpc-cli sclang"`. The script `sclang` of the root stays `yarn --cwd plugins/example sclang`.
- `yarn sclang` now runs the CLI from `dist`, so it needs `yarn build:packages` first, like `yarn dev:plugin`. It does not build the packages itself: a build empties `dist`, which a running `yarn dev:plugin` reads.

### sclang from the PATH

- `scripts/quark.ts`, `packages/sclang-rpc/test/sclang/harness.ts` and `plugins/example/test/harness.ts` take `process.env["SCLANG"] ?? "sclang"`. The error of `scripts/quark.ts` names both fixes.
- These are four copies of one line, in three packages and the scripts of the root. Each one stays, as the clean-code rules ask across the boundaries of packages.
- `src-tauri` and `docs/app.md` do not change.

### Test

One new test in `test/cli.test.ts`, through the bin:

- "sclang runs `sclang -i rpc` with the include paths of `plugin.config.ts`, the port of `bridge.config.json` and the arguments after it, and exits with its code".
- A fake sclang in `SCLANG`, a script that writes its arguments and `SCLANG_RPC_PORT` to a file, then exits with 3. The test of `src-tauri/src/sclang.rs` uses the same kind of script.
- Bug: an include path, the port, `SCLANG_RPC_PORT` or an argument gets lost, or the command exits with 0.

### Docs

- The README of the CLI: the command `sclang`, and sclang from the PATH.
- `CLAUDE.md`: `yarn sclang` and `yarn test:sclang` run the sclang of the PATH, and `SCLANG` overrides it.
- `docs/development.md`: step 2 of "A plugin" names `sclang-rpc-cli sclang`, and the need for sclang on the PATH.
- `docs/plugins.md`: "The page alone" and "Write a plugin" name the command and the script of the example.
- `.claude/skills/run-sc-app/SKILL.md`: the prerequisite of sclang on the PATH. "Editor against the real sclang" builds the packages first, because `yarn sclang` runs the CLI from `dist`.
- `quarks/RPC/README.md` stays: `yarn sclang` still sets `SCLANG_RPC_PORT`.

### Workflow

- On `feat/sclang-rpc-cli` in the main checkout, which PR #54 tracks. I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit through the hook, then a push to PR #54 and a short report. If a check fails in a way that the plan does not foresee, I stop and ask.
- Before a run with real ports, I read which processes listen on 3001, 1430, 57131 and UDP 57120.

### Step 0: the plan

- This plan, as a new section of `plans/sclang-rpc-cli.md`.

### Step 1: the command sclang

- The test first, which fails. Then `src/sclang.ts`, `src/cli.ts` and the script of the example.
- Checks:
  - `yarn workspace sclang-rpc-cli check` and `test`, and rslint.
  - With the real sclang, run with `yarn sclang` and stdin from a pipe: `0.exit` ends sclang, its scsynth and the command with 0. A SIGINT to the process group, as a Ctrl-C sends, and a SIGTERM to the command each leave no sclang and no scsynth.
  - The flows of run-sc-app that run `yarn sclang`: "Plugin in the browser" and "Plugins in the page of the app, with the real sclang".

### Step 2: sclang from the PATH

- The three places in Node.
- Checks:
  - `yarn test:sclang` passes, with the sclang of the PATH: here the wrapper `~/.bin/sclang`.
  - `scripts/quark.ts` with a PATH without sclang, and no `SCLANG`, stops with the error that names both fixes. I do not run `yarn quark:install` itself: it installs the quark again, in the configuration of sclang of this machine.
  - `yarn test` and `yarn build`.

### Step 3: the docs and the skill

- The docs above.
- Checks: Prettier, and the linter of simple-english on each changed file, with no new hit.

### Verification, in short

- `yarn test`, with the new test of the CLI, and `yarn test:sclang` with the sclang of the PATH.
- `yarn sclang` with the real sclang: the include path of the example, the port of `bridge.config.json`, and the end on `0.exit`, on Ctrl-C and on SIGTERM.
- The flows of run-sc-app that run `yarn sclang`.

### Done

Measured on 2026-12-10, on this branch:

- `yarn test` passes 99 tests at the root, then 11 of the example. `yarn test:sclang` passes 38 tests, then 13, with the sclang of the PATH. `yarn build` passes.
- The real sclang ran 5 s after its boot. Then `0.exit` ended sclang and scsynth, with the code 0, and so did a SIGINT to the process group, with 130. A SIGTERM to the command ends sclang without its scsynth, as a SIGINT or a SIGTERM to sclang alone does. The user accepted that, and the README of the CLI says so.
- A `0.exit` at the moment of the boot leaves scsynth too, with or without the CLI. sclang quits only a server that runs.
- The flows "Plugin in the browser" and "Plugins in the page of the app" pass with `yarn sclang`.
