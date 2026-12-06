# Plan: the commands of the CLI

## Context

Phases 1 and 2 of `plans/roadmap.md` are on `main` (PRs #23 and #24). On 2026-12-06 the user asked for new commands of `sclang-rpc-bridge`:

1. `build --app` becomes `lib`.
2. `build` builds the page alone and the bridge, as the Node guide of Rspack shows (<https://rspack.rs/guide/integrations/node>). The bridge is the WebSocket server, and it also serves the files of the page.
3. `build --frontend-only` builds only the page.
4. `dev --no-bridge` becomes `dev --frontend-only`, for symmetry.
5. No option installs a plugin in a folder. The CLI stays minimal.

The user accepted my four recommendations:

- The server is one bundle, with only the Node modules and the two optional native modules of `ws` outside it. The Rspack guide keeps `node_modules` outside. With that guide, our server imports `sclang-rpc-bridge`, a devDependency of the plugin, so `dist` runs only inside the plugin.
- `lib --watch` stays, for `npm run tauri dev`.
- The plugin keeps its `rsbuild.config.ts`, which the CLI loads, as `dev` does now.
- The key `dev` of `plugin.config.ts` becomes `bridge`, because the builds use it too.

Measured on 2026-12-06: Rsbuild bundles the Node bridge, with `ws` and `sclang-rpc/node`, into one `server.mjs` of 175 kB. Copied to a folder without `node_modules`, it answers HTTP with 426 and opens a WebSocket. The build gives two warnings, for `bufferutil` and `utf-8-validate`, which `ws` loads in a `try`.

## The commands after this branch

```
dev [--frontend-only]     the dev server of the page alone, and the bridge unless --frontend-only
build [--frontend-only]   the page alone in dist/frontend, and its server in dist/server unless --frontend-only
lib [--watch]             the library for the app in dist/lib, again at each change with --watch
bridge                    the bridge alone
sclang                    sclang -i rpc on the UDP port of the plugin
```

- `node dist/server/index.mjs` starts the bridge, which serves the page at `http://127.0.0.1:<wsPort>/`.
- Each output has a folder of its own, because Rsbuild empties the output folder of its build.
- To install a plugin, you copy its `dist/lib` to `<app dir>/plugins/<id>`. Under `npm run tauri dev`, `scripts/dev-tauri.mjs` links `appdir/plugins/example` to `plugins/example/dist/lib`.

## Workflow

- Branch `feat/cli-commands`, from `main`. I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- Before each compile or build, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, I read which processes listen on 1420, 1430, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- In step 6, the real app plays the sine of `main.scd` for about 10 s.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`, which `TODO.md` describes. "The smoke test passes" means every other check.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Then I push, open the PR, and merge it with `gh pr merge --merge`.
- At the end, I remove the JS and TS build outputs again, as you asked after phase 2.

## Step 0: the plans

One commit:

- This plan, as `plans/cli-commands.md`.
- `plans/roadmap.md`: phase 3 becomes these commands, decision 3 is taken, and the decisions above join it.

## Step 1: the key `bridge`

- `src/plugin.ts`: `PluginConfig.dev` becomes `bridge`.
- `src/settings.ts`: `readSettings` reads `bridge`, and its errors say `bridge.wsPort` and `bridge.sclang`.
- `src/definition.ts`: `checkPlugin` checks `bridge`. A configuration with the old key `dev` gets the error `dev is now bridge`. Without the error, the CLI ignores its port.
- `client.d.ts`: the comment of `SCLANG_RPC_URL`.
- The example: `plugin.config.ts` holds `bridge`.
- Tests: `settings.test.ts`, `cli.test.ts`, `definition.test.ts` with the case of the old key, and `rsbuild.test.ts`.
- Docs: `docs/plugins.md`, `docs/development.md`, the configuration in the README of the bridge, `CLAUDE.md`, and two lines of `SKILL.md`.

Checks: `npm test` and `npm run build` pass.

## Step 2: `lib`, and `dev --frontend-only`

The CLI:

- `src/command.ts`: `dev [--frontend-only]`, `lib [--watch]`, `bridge` and `sclang`. `--frontend-only` goes only with `dev`, and `--watch` only with `lib`. `--no-bridge`, `--app` and `--app-dir` go. `build` comes back in step 4.
- `src/library.ts`: no `appDir` and no check of the app directory. The output is `dist/lib`, with `cleanDistPath: !watch`. Otherwise, the first compile of a watch build empties the folder that the app reads through the link.
- `src/cli.ts`: `lib` calls `buildLibrary(cwd, { watch })`.
- `src/rsbuild.ts`: the page alone goes to `dist/frontend` by default, not `dist/page`.

The example and the workflows:

- `package.json`: `"build": "tsc && rsbuild build && sclang-rpc-bridge lib"`, and `"lib": "sclang-rpc-bridge lib"` instead of `build:app`.
- `scripts/dev-tauri.mjs`:
  - It links `appdir/plugins/example` to `plugins/example/dist/lib`, with an absolute path.
  - It replaces an old link. It also replaces a folder that holds only `index.js` and `manifest.json`, the output of the old `--app-dir`. Anything else stops the script, with a message.
  - Then it runs `npm --prefix plugins/example run lib` once. Then it starts the dev server of the app and `lib -- --watch`.
- `app.sh stop` stops `sclang-rpc-bridge lib --watch`.
- `SKILL.md`: the flows build the library with `lib`, and link `$R/plugins/example` to `plugins/example/dist/lib` for `SC_APP_PLUGINS_DIR`. The driver does not change.

Rust, because the app now reads the example through a link:

- `plugins.rs`: a test that `list` gives a plugin folder that is a link.
- `bridge.rs`: a test that a file under a linked plugin folder gets 200.

Tests:

- `command.test.ts`: `dev --frontend-only`, `lib --watch`, and the errors.
- `library.test.ts`: the output in `dist/lib`. With `watch`, a file in `dist/lib` stays after the first compile, and `close()` ends the watch. The tests of `appDir` go.

Docs: `docs/plugins.md`, `docs/app.md`, `docs/development.md`, the README of the bridge and `CLAUDE.md`. They cover the library in `dist/lib`, the install by copy, the link of `npm run tauri dev`, `dev --frontend-only`, and `dist/frontend`.

Checks: `npm test`, `cargo test` and `npm run build` pass. The smoke test passes with `SC_APP_PLUGINS_DIR` through the link.

## Step 3: measure the server

No code gets committed. In the scratchpad, I build an entry like the one of step 4. It uses the built frontend of the example, and this configuration of Rsbuild:

- `output.target: "node"`, `output.module: true`, the file `index.mjs`.
- `bufferutil` and `utf-8-validate` external, as `commonjs`.

Checks:

- The build gives no warning, and the output imports only `node:` modules.
- Copied with `dist/frontend` to a folder without `node_modules`, `node server/index.mjs` serves `index.html` at `/` and a file of `static/`. A WebSocket opens on the same port.
- The entry finds `../frontend` from `import.meta.dirname` at runtime, in the copy.

Rules:

- If Rspack evaluates `import.meta.dirname` at build time, I set `module.parser.javascript.importMeta: "preserve-unknown"` and measure again.
- If that also fails, the entry takes its folder from `process.argv[1]`.
- One commit records the result in `plans/cli-commands.md`.

Result, on 2026-12-06:

- The build gave no warning, with `bufferutil` and `utf-8-validate` external. The output, `index.mjs` of 170 kB, imports only `node:module`.
- Rspack keeps `import.meta.dirname` in the output. In a copy without `node_modules`, it named the folder of the copy, and `../frontend` held `index.html`.
- The copy answered HTTP with 426 and opened a WebSocket. The bridge serves no files yet: step 4 adds them.
- The output holds the paths of the bundled modules in its comments, such as `CONCATENATED MODULE: ../../Users/...`. They show the folders of the machine that built it, so step 4 minifies the server.

## Step 4: `build` and `build --frontend-only`

The Node bridge, `src/bridge.ts`:

- `BridgeOptions.files`, a folder. A GET or a HEAD of a file of the folder gets the file, with its content type. `/` gets `index.html`.
- A path outside the folder, or a missing file, gets 404. Without `files`, every request without an upgrade gets 426, as now.

The command, in a new `src/build.ts`, `buildPlugin(root, { server })`:

- It loads `plugin.config.ts` and checks it, for its settings.
- The frontend: `createRsbuild` with the `rsbuild.config.ts` of the plugin, as `startDev` loads it, then `build()`. The output is `dist/frontend`. `startDev` and `buildPlugin` share one function that creates the Rsbuild of the plugin.
- The server, unless `--frontend-only`:
  - It writes the generated entry `node_modules/.cache/sclang-rpc-bridge/server.js`. The entry imports `startBridge` from the module that `import.meta.resolve("sclang-rpc-bridge")` gives.
  - The entry starts the bridge with the settings of `plugin.config.ts`, and `files` set to `../frontend`. It prints the URL of the page, and closes the bridge on SIGINT and SIGTERM. A busy port prints its error, and exits with 1.
  - `createRsbuild` builds the entry with the settings of step 3, into `dist/server/index.mjs`.
  - The tests run the CLI from its TypeScript sources. The CLI then resolves the other packages of the repo from their sources too, with the condition `source`.
- `src/command.ts` and `src/cli.ts`: `build [--frontend-only]`. The command prints the folders, and how to start the server.

Tests:

- `bridge.test.ts`: with `files`, `/` gets `index.html`, a file gets its type, and a path outside gets 404. Without `files`, the test of 426 stays.
- New `build.test.ts`: a temporary plugin with `rsbuild.config.mjs` and `src/index.js`.
  - `build` gives `dist/frontend/index.html` and `dist/server/index.mjs`.
  - The server, started with `node`, serves `index.html` and opens a WebSocket.
  - `--frontend-only` gives no `dist/server`.
- `command.test.ts`: `build` and its option.

The example: `"build": "tsc && sclang-rpc-bridge build && sclang-rpc-bridge lib"`.

Docs:

- `docs/plugins.md`: "The page alone" becomes "The page alone and its server".
- `docs/bridge.md`: the Node bridge of a built page serves its files.
- `docs/development.md`: the ports and the builds.
- `docs/architecture.md`, the README of the bridge and `CLAUDE.md`.

Checks: `npm test` and `npm run build` pass.

## Step 5: run-sc-app

- `SKILL.md` gets a new flow, "The built page with its server":
  - `npx sclang-rpc-bridge build`, then a copy of `dist` to `$R/built`, a folder without `node_modules`.
  - `node $R/built/server/index.mjs`, and sclang with `main.scd` through the pipe.
  - `driver.mjs repl --real` with `SC_APP_PORT=57131`. The page shows 440 Hz, and 220 Hz after `~freq.set(220)`.
- The test counts.

## Step 6: end to end, review and PR

- The smoke test with `SC_APP_PLUGINS_DIR` through the link.
- The flow "Plugin in the browser", with the results of now.
- The flow "Plugins in the page of the app, with the real sclang", with `lib`.
- The flow "The built page with its server".
- The real app under `npm run tauri dev`: `app.sh start`, `app.sh shot`, `app.sh stop`. The slider shows 440 Hz, from the link. While it runs, a touch of `src/Slider.tsx` changes `appdir/plugins/example/index.js`, and `manifest.json` stays.
- The reviewer, the fixes, and `plans/roadmap.md`. Then the PR "The commands of the CLI: lib, build with its server, and --frontend-only", and the merge.
- Then I remove the build outputs.

## Verification

- `npm test`: the new tests of `command`, `library`, `bridge` and `build`.
- `cargo test`: the two tests of the link.
- `npm run build`: the example builds its frontend, its server and its library.
- End to end: the four flows of run-sc-app, and the real app with the watch of the library. Also the copy of the built page, which runs without `node_modules`.
