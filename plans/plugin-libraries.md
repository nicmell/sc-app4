# Plan: phases 1 and 2 of the roadmap

## Context

`plans/roadmap.md` holds the target of the plugins and the order of the work. On 2026-12-06 the user approved phases 1 and 2, to implement in total autonomy:

- Phase 1: `sclang-rpc-plugin` merges into `sclang-rpc-bridge`.
- Phase 2: the app loads each plugin as a library from `plugins/<id>` in its app directory. The axum server of the Rust bridge serves that folder.
- Each phase gets its own branch, which a PR merges into `main` at the end of the phase. Phases 3 and 4 wait for a later discussion.
- A plugin in the app gets no hot reload. The user accepted that.

The roadmap left decisions open. Phases 1 and 2 need these, which I take on my own:

- Decision 1: the library is an ES module. The app fills a registry of the shared modules, and the build maps their imports to it. Module Federation leaves the app and the plugins. Step 2.2 measures it first, with a rule for each result.
- Decision 2: `id` names the plugin, its folder and the prefix of its CSS classes. `name` goes with Module Federation.
- Decision 3, `dev` to `bridge`, waits for phase 3, because it concerns the page alone.
- Decision 4: the contract is `sclang-rpc-bridge/plugin`, with no Node imports, because the page of the app bundles it.
- Decision 5 changes. The Node bridge stays as it is. The driver of run-sc-app serves a plugins folder itself, as a static server with CORS. That is test code, and the contract of the bridges does not change.
- Decision 7: a new release app starts with no plugins. `sclang-rpc-bridge build --app --app-dir "$HOME/Library/Application Support/com.nick.sc-app"` installs one.

## Workflow

- I implement every step myself, on Opus 5.5 at max effort. Each step ends with its checks and one commit. Then I report in a few lines and go on.
- If a check fails in a way that the plan foresees, I apply its rule. If the fix stays inside the plan, I make it. Otherwise I stop and ask.
- Before each compile or build, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow of run-sc-app or a start of the app, I read which processes listen on 1420, 1430, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- In step 2.6, the real app plays the sine of `main.scd` on the speakers, twice. Each time I stop the app right after the screenshot, about 10 s after its start.
- At the end of each phase I push the branch and open a PR with `gh pr create`. Then I merge it with `gh pr merge --merge`, like PRs #20 to #22. The repo has no CI.
- Before the PR of phase 2, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`, which `TODO.md` describes. "The smoke test passes" below means every other check.

## Phase 1: one package for the tools of a plugin

Branch `refactor/plugin-package`, from `main`.

### Step 1.0: the plans

One commit, before any code:

- `plans/roadmap.md`, with the answers of the user and the decisions above. The open questions keep only the page alone on `file://` and the editor.
- This plan, as `plans/plugin-libraries.md`.
- The line "Plans" in `CLAUDE.md`, which the working tree holds already.

### Step 1.1: the move

`git mv` keeps the history of each file:

- `packages/sclang-rpc-bridge/src/rsbuild.ts`, which holds `startDev`, becomes `src/dev.ts`. This frees the name.
- `packages/sclang-rpc-plugin/src/index.ts` becomes `packages/sclang-rpc-bridge/src/plugin.ts`.
- `packages/sclang-rpc-plugin/src/rsbuild.ts` becomes `packages/sclang-rpc-bridge/src/rsbuild.ts`.
- `client.d.ts` and `test/rsbuild.test.ts` move to the same places in `packages/sclang-rpc-bridge`.
- `git rm` removes the rest: `package.json`, `rslib.config.ts`, and two tsconfig files that match those of the bridge. Then `rm -rf` removes the folder, with its `dist` and `node_modules`.

Edits in `sclang-rpc-bridge`:

- The imports: `sclang-rpc-bridge/settings` becomes `./settings.ts`, and `./index.ts` becomes `./plugin.ts`. `src/cli.ts` and `test/cli.test.ts` import `startDev` from `dev.ts`.
- The name of the package changes in `GENERATED`, which becomes `node_modules/.cache/sclang-rpc-bridge/plugin.js`. It also changes in the header of the generated module, in the names of the Rsbuild plugins, and in the temporary folders of the test.
- `package.json` gets the exports `./plugin`, `./rsbuild` and `./client`, and `client.d.ts` in `files`.
- The export `./settings` goes, because its only user outside the package was `sclang-rpc-plugin`.
- The peers of `sclang-rpc-plugin` join: `@module-federation/rsbuild-plugin` 2.9.4 and `react`. So do its devDependencies `@module-federation/rsbuild-plugin` and `@types/react`.
- The description names the contract and the Rsbuild plugins.

The users of the package:

- Root `package.json`: the workspace goes, with `-w sclang-rpc-plugin` in `build:packages` and its check in `build`. The devDependency `sclang-rpc-plugin` becomes `sclang-rpc-bridge`.
- The app: `rsbuild.config.ts` imports `sclang-rpc-bridge/rsbuild`. `src/env.d.ts` and the three files of `src/plugins/` import `sclang-rpc-bridge/plugin`.
- The example: `plugin.config.ts`, `rsbuild.config.ts` and `src/env.d.ts` take the new paths. `package.json` loses the devDependency `sclang-rpc-plugin`.
- `npm install` updates both lockfiles. It only removes packages and links.

Docs:

- `docs/architecture.md`: the table, the diagram of the workspaces, and the bullet about `dist`.
- `docs/plugins.md`: the packages, the import of `definePlugin`, the path of the generated module, the isolation, the section "Module Federation" and "Write a plugin".
- `docs/development.md`, `CLAUDE.md`, `packages/sclang-rpc-bridge/README.md`, and the test counts in `.claude/skills/run-sc-app/SKILL.md`.

Checks:

- `git grep sclang-rpc-plugin` finds only `plans/`.
- `npm test` passes: 31 tests in `sclang-rpc`, 24 in `sclang-rpc-bridge`, 15 in the app and 2 in the example.
- `npm run build` passes.
- The smoke test passes with `SC_APP_PLUGINS` and the dev server of the example, with its 2 checks of the plugins.
- The flow "Plugin in the browser" shows 440 Hz, then 220 Hz after `~freq.set(220)`. After `~freq = 220` it shows "~freq is not a control bus", and after the drag 632 Hz.

### Step 1.2: the PR

I push the branch, open the PR "One package for the tools of a plugin", and merge it. Phase 2 starts from the merge commit.

## Phase 2: the plugins of the app as libraries in the app directory

Branch `feat/plugin-libraries`, from `main` after the merge of phase 1.

### Step 2.1: the server of the app serves the plugins folder

Rust:

- New `src-tauri/src/plugins.rs`:
  - `resolve(dir, path)`: the file of `path` under `dir`. Each component of `path` must be a plain name, so `..`, a root and an empty path give `None`. It checks the path without a canonical path, so a symbolic link inside the folder still works.
  - `content_type(path)`: `text/javascript` for `.js` and `.mjs`. It also gives a type for `.json`, `.css`, `.html`, `.svg`, `.png`, `.wasm`, `.map`, `.txt` and `.scd`. The rest gets `application/octet-stream`. WebKit refuses a module without a JavaScript type.
- `bridge.rs`: `start` takes the plugins folder. The router gets `GET /plugins/{*path}` before the fallback of the upgrade.
  - An answer carries `Content-Type`, `Access-Control-Allow-Origin: *` and `Cache-Control: no-cache`.
  - A missing file or a refused path gets 404. Every other request stays as now.
- `Cargo.toml`: the feature `fs` of tokio, for `tokio::fs::read`. A feature adds no crate, so `Cargo.lock` stays.
- `config.rs`: `dev_app_dir()` gives the `SC_APP_DIR` of a debug build. `dev_dir()` becomes that folder plus `config`.
- `lib.rs`: the plugins folder is `dev_app_dir()` plus `plugins`, or else `app_config_dir()` plus `plugins`. `start` passes it to the bridge.

Tests:

- `plugins.rs`: `resolve` takes `example/index.js`. It refuses `../config/config.json`, `example/../../x`, `/etc/passwd` and an empty path. `content_type` gets a few names.
- `bridge.rs`, over raw TCP like `plain_http_gets_426`:
  - A file gets 200, its type, the two headers and its bytes.
  - A missing file gets 404, and so do `/plugins/../config.json` and `/plugins/%2e%2e/config.json`.
  - `plain_http_gets_426` still passes.

Docs: the route of the Rust bridge and the files in its warning go to `docs/bridge.md`. The plugins folder goes to `docs/app.md`. `cargo test` passes.

### Step 2.2: measure before the switch

The probe and the snippet leave the tree after the measurement, so no code gets committed.

- `appdir/plugins/probe/` gets three files, which I write by hand: `manifest.json` with `{ "id": "probe" }`, `index.js` and `part.js`. `index.js` imports `./part.js`, reads React from the registry, and exports `{ part, react, from: import.meta.url }`.
- A snippet in `src/plugins/index.tsx` puts `{ react: React }` in the registry. It fetches the manifest of the probe, and imports `index.js` with `/* webpackIgnore: true */`. Both results go to the output panel.
- `appdir/config/config.json` gets `"plugins": []` for the measurement, so no main plays a sine. I restore the file after.
- Run 1, with the page on `http://localhost:1420`: `app.sh start`, `app.sh shot probe-dev.png`, `app.sh stop`.
- Run 2, with the page on `tauri://localhost`, as in a release build:
  - `npm run build`, then `cargo build --features tauri/custom-protocol` in `src-tauri`.
  - `SC_APP_DIR=$PWD/appdir src-tauri/target/debug/sc-app` in the background.
  - `app.sh shot probe-tauri.png`, then `app.sh stop`.

Rules:

- If both runs show the manifest and `"react":"function"`, decision 1 holds, and step 2.3 follows.
- If run 1 passes and run 2 fails, the window cannot reach `http://127.0.0.1` from `tauri://localhost`. Then a URI scheme protocol of Tauri serves the same folder to the window, with the code of step 2.1, and the axum route goes. The rest of the plan stays.
- If the fetch passes and the import fails, I fix the headers from the error. If no module import can work, Module Federation stays inside the CLI, with the format `mf` of Rslib. Then I rewrite steps 2.3 and 2.4 in the plan before I go on.
- One commit records the result in `plans/plugin-libraries.md`. I tell you the result in a few lines, and go on.

Result, on 2026-12-06:

- Run 1, on `http://localhost:1420`. The output panel showed `PROBE fetch http://localhost:1420: {"id":"probe"}`. It also showed `PROBE import http://localhost:1420: {"part":"part","react":"function","from":"http://127.0.0.1:57131/plugins/probe/index.js"}`.
- Run 2, on `tauri://localhost`: the same two lines, with that origin. The status bar showed `sclang 3.14.1 · UDP 57120`, so the WebSocket to the bridge works from that origin too.
- So decision 1 holds. On both origins, WKWebView fetches a file of the server of the app, and imports a module with its relative import. The module reads React from the registry.

### Step 2.3: `sclang-rpc-bridge build --app`

The contract, in `src/plugin.ts`:

- `SHARED_MODULES`: `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime`, `sclang-rpc` and `sclang-rpc/react`. Its type is `SharedModule`.
- `SHARED_GLOBAL`, the name of the registry: `__SC_APP_SHARED__`.
- `PluginManifest`: `id`, `sdkVersion` and `entry`.
- The file keeps only type imports, because the page of the app bundles it.

New `src/definition.ts`:

- `checkPlugin`, `writeDefinition` and `GENERATED` move there from `src/rsbuild.ts`.
- `checkPlugin` gets the rule of the id: lowercase letters, digits and dashes, with a letter first.
- The generated module imports each component statically, and its `load` returns that module. So the library is one file, with no chunk to load.

New `src/library.ts`: `buildLibrary(root, { appDir, watch })`. It loads `plugin.config.ts` with `loadConfig`, checks it, writes the definition, and runs `createRslib` with:

- `format: "esm"`, `bundle: true`, and the definition as the entry `index`.
- `output.target: "web"`, because the default of Rslib is `node`, and `output.autoExternal: false`.
- one external per shared module: `var globalThis["__SC_APP_SHARED__"][name]`.
- `output.injectStyles: true`, so the CSS goes into the JS.
- the classes of the CSS Modules as `<id>__[local]-[hash:base64:6]`, the rule of `.scd` as `asset/source`, and `pluginReact`.
- the output in `dist/app`, or in `<appDir>/plugins/<id>`, with `cleanDistPath: true`.
- an Rsbuild plugin that emits `manifest.json` with `processAssets`, so a watch build writes it too.

The command:

- `src/command.ts` and `src/cli.ts`: `build --app [--app-dir DIR] [--watch]`. `--watch` runs until SIGINT or SIGTERM.
- `build` without `--app` fails, with a message: until phase 3, `rsbuild build` builds the page alone.
- `package.json`: `@rslib/core` 1.1.0 moves to the dependencies, and `@rsbuild/plugin-react` 2.1.1 joins them. The root lockfile holds both already.

Tests:

- `test/library.test.ts` builds a temporary plugin with a component, a CSS Module and `main.scd`.
  - Its `dist/app` holds `index.js` and `manifest.json`, and no CSS file.
  - `index.js` reads `__SC_APP_SHARED__`, has no import statement, and holds the class prefix and the text of `main.scd`. With one entry, Rslib extracts no runtime chunk.
  - With `appDir`, the files go to `<appDir>/plugins/<id>`.
- `test/command.test.ts`: the new options and their errors.
- The test of the checks gets the cases of the id.

Docs: the command goes to `packages/sclang-rpc-bridge/README.md`. By hand, I run `npx sclang-rpc-bridge build --app --app-dir <scratchpad>` in `plugins/example`, and read its `index.js`.

### Step 2.4: the switch

Contract and CLI:

- `src/plugin.ts`: `SDK_VERSION` becomes 4. `CatalogEntry` becomes `{ id, url }`, with the URL of the folder of the plugin. `ManifestData` and `PluginConfig.name` go.
- `src/rsbuild.ts`: `pluginSclangRpc` keeps the checks, the class prefix, `SCLANG_RPC_URL` and the restart on `plugin.config.ts`. The class prefix is now the id.
  - It puts the page alone in `dist/page`, so `build --app` can use `dist/app`.
  - Module Federation goes, with `SHARED`, the generated module, `pluginSclangRpcHost`, the lazy compilation, `assetPrefix` and the rule of `.scd`.
- `package.json` loses `@module-federation/rsbuild-plugin`.

Rust:

- `plugins.rs`: `list(dir, base)` gives one `{ id, url }` per folder with a `manifest.json`, in the order of the ids. A missing folder gives an empty list.
- `lib.rs`: `__SC_APP_PLUGINS__` is that list, with the base `http://127.0.0.1:<wsPort>/plugins/`.
- `config.rs`: the key `plugins` goes, with `default_plugins`, `is_catalog`, `Config.plugins` and their tests. An old file keeps the key, and the app ignores it.

The page:

- New `src/plugins/shared.ts`: the registry, typed `Record<SharedModule, object>`, so `tsc` refuses a missing or an extra module. `shareModules()` puts it in `globalThis`.
- New `src/plugins/manifest.ts`: `checkManifest(entry, manifest)` returns the URL of the entry. It throws for another version of the contract, with the message of now, for another id, and for a missing entry.
- New `src/plugins/manifest.test.mjs`. The root script `test` gets `--conditions=source`, so the test imports `SDK_VERSION` from the source.
- `src/plugins/load.ts`: `shareModules()`. Then, for each plugin: its `manifest.json`, `checkManifest`, `import(/* webpackIgnore: true */ url)`, and its default export. `evaluateMains`, `PluginSlot` and their errors stay.
- `rsbuild.config.ts`: no `pluginSclangRpcHost`, and no copy of the example. Root `package.json`: no `@module-federation/*`.

The example and the workflows:

- `plugin.config.ts` loses `name`. `package.json` loses `@module-federation/*`, and gets `"build:app": "sclang-rpc-bridge build --app"`. `build` runs it after `rsbuild build`.
- The comment of `resolve.symlinks: false` in its `rsbuild.config.ts` names the second copy of React.
- `scripts/dev-tauri.mjs` runs `npm --prefix plugins/example run build:app -- --app-dir <SC_APP_DIR>` once. Then it starts the dev server of the app and the same build with `--watch`. The app reads the folder at its start, so the first build ends before the dev server answers.
- `app.sh stop` frees port 1420, and stops the watch build.
- `driver.mjs`: `SC_APP_PLUGINS_DIR` replaces `SC_APP_PLUGINS`. The driver serves that folder over HTTP with CORS, on a free port. It gives the page the list of the plugins, as the app does. The check of the classes uses the ids.
- `SKILL.md`: the smoke test with plugins, the flow "Plugins in the page of the app", `app.sh`, and the test counts. The flow uses `sclang-rpc-bridge bridge`, and the library in `$R/app`.
- `npm install` updates both lockfiles.

Checks:

- `npm test`, `npm run build` and `cargo test` pass.
- `plugins/example/dist/app` holds `index.js` and `manifest.json`.
- The bundle of the app keeps a native `import(` for the plugins.

### Step 2.5: docs

- `docs/plugins.md`: the introduction, `plugin.config.ts` without `name`, the generated module, and the library: the registry, the shared modules, the manifest and the CSS. Also the loading diagram, the plugins folder instead of the catalog, and the isolation with the id.
- `docs/plugins.md` also gets "Write a plugin", the warning about the sandbox, and a rule for authors: names in sclang start with the id of the plugin.
- `docs/app.md`: the start diagram, the table of keys without `plugins`, the plugins folder, and "The page" without `asyncStartup`.
- `docs/architecture.md`, `docs/development.md` with the diagram of `tauri dev` and the ports, `docs/README.md` and `README.md`.
- `CLAUDE.md`: the introduction, the commands, "Where things are", and the gotcha of port 3001.
- The description of the root `package.json`.
- `TODO.md`: the item about the debug catalog goes, because no catalog default exists now.

### Step 2.6: end to end, review and PR

- The smoke test with `SC_APP_PLUGINS_DIR` passes, with its 2 checks of the plugins. `calls` shows the `eval` of `main.scd`.
- The flow "Plugin in the browser" gives the results of step 1.1, without Module Federation.
- The flow "Plugins in the page of the app, with the real sclang" shows 440 Hz with no evaluation by hand. After `~freq.set(220)` from the editor, it shows 220 Hz.
- The real app under `npm run tauri dev`: `app.sh start`, `app.sh shot`, `app.sh stop`. The slider shows 440 Hz, from `appdir/plugins/example`.
- A debug build with `tauri/custom-protocol`, with the page on `tauri://localhost`, gives the same screenshot.
- `nick-rules:reviewer` reviews the branch, and I fix what it finds.
- `plans/roadmap.md` records what phases 1 and 2 changed.
- I push the branch, open the PR "The plugins of the app as libraries in the app directory", and merge it.

## Verification

- Phase 1: `npm test` with 72 tests, `npm run build`, the smoke test with the 2 checks of the plugins, and the flow "Plugin in the browser".
- Phase 2: `cargo test` for the route and the list, `npm test` for the library build and `checkManifest`, and `npm run build`.
- Phase 2, end to end: the three flows of run-sc-app, and the real app on both origins, `http://localhost:1420` and `tauri://localhost`.
