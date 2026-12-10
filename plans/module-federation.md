# Plan: the library of a plugin as a remote of Module Federation

## Context

On 2026-12-10 the user asked to build the library of a plugin with Module Federation and Rslib. The manifest of the widgets is the `mf-manifest.json` that Module Federation generates, with our data added through `additionalData`. The rest stays as close to Module Federation, and as simple, as it can. Style isolation stays out of scope. A host configuration of Module Federation in the app is accepted. The branch starts from `feat/widget-entries`.

The user took these decisions on 2026-12-10:

- The id of a plugin is an identifier: lowercase letters, digits and `_`, with a letter first. Module Federation names its container after it.
- Each plugin carries the runtime of Module Federation in its entry, about 123 KB minified, 218 KB as Rslib builds it. `externalRuntime` waits.

Measured on 2026-12-10 in a scratch spike (MF 2.9.5, Rsbuild 2.3.5, Rslib 1.1.0, React 19.3.1, headless Chrome):

- `@module-federation/rsbuild-plugin` 2.9.5 is the newest version at least 7 days old, with the peer `@rsbuild/core ^1.3.21 || ^2.0.0-0`. The install passes `npmMinimalAgeGate: 7d`.
- `manifest.additionalData({ stats })` exists in the types, though the docs do not show it. `generateManifest` copies only `id`, `name`, `metaData`, and some fields of `shared`, `remotes` and `exposes`. So our data goes in `stats.metaData.scApp`, and it reaches `mf-manifest.json` whole.
- Rslib with `format: "mf"` and one expose per widget gives a remote entry of type `global`, and a JS chunk and a CSS file for each expose, with hashed names. The manifest lists them per expose.
- A page with only the runtime, `createInstance` with `shared: { react: { lib: () => React } }`, `registerRemotes` and `loadRemote("example/example.slider")`, renders both widgets. The remote shares React with `import: false` and bundles none: `useState` works. The runtime links the CSS of each expose in the page, and two exposes share one instance of a module. `assetPrefix: "auto"` gives `publicPath: "auto"`, and the assets resolve from the URL of the manifest.
- With one widget on the page, the browser fetches only the JS and the CSS of that expose.
- `name: "my-plugin"` fails the build: "Library name base (my-plugin) must be a valid identifier when using a var declaring library type".

## The library after this branch

- `sclang-rpc-cli lib` builds the library with `lib: [{ format: "mf" }]`, which the CLI puts over `rslib.config.ts`, and `pluginModuleFederation` of `@module-federation/rsbuild-plugin`:
  - `name`: the id of the plugin.
  - `exposes`: `./<widget id>` for each widget, with the module that the probe of `src/widgets.ts` finds.
  - `shared`: each module of `SHARED_MODULES`, with `singleton: true`, `import: false` and `requiredVersion: false`. The page holds the one copy, and our packages are `portal:` links with no version range.
  - `manifest.additionalData`: `metaData.scApp = { sdkVersion, includePaths, widgets }`, each widget with its slot and its title. The name of its expose is its id.
  - `dts: false`.
- `buildLibrary` loads `plugin.config.ts` and runs the probe before `createRslib`, because the options of the plugin of Module Federation come from them.
- `pluginLibrary` keeps the target `web`, `refuseUiFiles`, the prefix of the classes, `dist/lib`, the copies of the include paths, `cleanDistPath: false` and the clean-up by device and inode. It sets `assetPrefix: "auto"`.
- These go: the entries `widget-N`, `runtimeChunk: "single"`, our `manifest.json`, the externals of the shared modules, `injectStyles`, and the registry `__SC_APP_SHARED__`.
- `PLUGIN_ID` becomes `/^[a-z][a-z0-9_]*$/u`.

## The contract after this branch

`packages/sclang-rpc-cli/src/plugin.ts`:

- `SDK_VERSION` becomes 11.
- `PluginMetaData`, the type of `metaData.scApp`: `{ sdkVersion, includePaths, widgets: Record<string, { slot, title }> }`.
- `PluginManifest`, `ManifestWidget` and `SHARED_GLOBAL` go. `SHARED_MODULES`, `SLOTS`, `Widget`, `PluginConfig` and `definePlugin` stay.

## The app after this branch

- A dependency on `@module-federation/runtime` 2.9.5. The app has no build plugin of Module Federation.
- `src/plugins/shared.ts`: the same typed map of the shared modules, so tsc still refuses a missing one. It gives the `shared` of `createInstance`, each module with `lib`, `singleton: true` and `requiredVersion: false`.
- `src/plugins/load.ts`: one instance of the runtime for the page. For each plugin of the catalog, `loadPlugin` fetches `mf-manifest.json` and checks it, then calls `registerRemotes` with the URL of that manifest. The `component` of each widget calls `loadRemote("<plugin id>/<widget id>")`, and refuses a module whose default export is no component.
- `src/plugins/manifest.ts`: `checkManifest` checks `name`, the id of the folder, and `metaData.scApp`: its `sdkVersion`, and widgets with a slot of `SLOTS` and a title.
- `PluginSlot` does not change.
- `src-tauri/src/plugins.rs`: `SDK_VERSION` 11. The catalog lists the folders with a `mf-manifest.json`. The include paths come from `metaData.scApp.includePaths`, when `metaData.scApp.sdkVersion`, `name` and `metaData.scApp.widgets` pass.
- The driver of run-sc-app lists the folders with a `mf-manifest.json`.

## The example after this branch

`plugin.config.ts`, `App.tsx` and the page alone do not change. The id `example` is an identifier. Its `yarn.lock` takes the packages of Module Federation, through the `portal:` link of `sclang-rpc-cli`.

## Step 1: the measurements, before the code

On the branch, with the dependencies installed and no commit:

1. The real app loads a remote of Module Federation from the route of the plugins: the remote entry is a classic script, and phase 2 measured only an ES module. I copy the remote of the spike to `appdir/plugins/mfprobe/`, and add a snippet to `src/plugins/index.tsx` that loads it and renders one widget. Run 1 on `http://localhost:1420` under `yarn tauri dev`, run 2 on `tauri://localhost` in a debug build with `tauri/custom-protocol`. The snippet and the probe leave the tree after. If WKWebView refuses the script on either origin, I stop and report.
2. `library: { type: "global", name: "__sc_app_plugin_<id>" }`. A container named after the id is a global of the page, and a plugin named `name` or `status` would write over `window.name` or `window.status`. If Module Federation takes the option and the runtime follows `metaData.globalName`, the plan sets it.
3. The runtime of Module Federation in the tests of the CLI, under happy-dom, with the library on a local server. If it loads the remote, the first test of `library.test.ts` renders the widgets through `loadRemote`. If not, that test checks the manifest, and the smoke test of run-sc-app covers the render.
4. `requiredVersion: false` for `sclang-rpc` and `ui-components`, which the example links with `portal:`: the build passes, and the page logs no warning.
5. The CLI puts `lib: [{ format: "mf" }]` over a `rslib.config.ts` without `lib`, such as the one of the example.

## Tests

Each new or changed test names its bug.

- `packages/sclang-rpc-cli/test/library.test.ts`:
  - The first test, as step 1.3 decides. Through `loadRemote`: "each widget of the manifest renders from its expose, with the React of the page and its CSS". Bugs: an expose names the wrong module, or the remote bundles its own React, which breaks the hooks. Without the runtime: "`mf-manifest.json` names one expose per widget, with its JS and its CSS, `metaData.scApp` names the widgets, and the shared modules have no asset". The bugs are the same.
  - The probe, the build that fails, the build that succeeds, the rename by case, the watch build, `.env`, the target and the sheet of `ui-components` keep their bugs. Their fixtures and reads follow the files of Module Federation.
- `packages/sclang-rpc-cli/test/plugin-config.test.ts`: the cases get the id `my-plugin`. Bug: Module Federation fails later, with a message about a library name.
- `src/plugins/manifest.test.ts`: the fixtures take the shape of `mf-manifest.json`. Changed: "the manifest gives the widgets of `metaData.scApp`". Bug: the page reads the widgets from the wrong place. The tests of the version, the plugin and a widget that is not valid keep their bugs.
- `src-tauri/src/plugins.rs` and `bridge.rs`: the fixtures become `mf-manifest.json`. The bugs do not change.

## Docs

- `docs/plugins.md`: the introduction; the rule of the id; "The manifest" becomes the manifest of Module Federation with `metaData.scApp`; "The library": the remote, its exposes and the runtime in its entry; the shared modules move from the registry to `shared`; "Loading": `registerRemotes` and `loadRemote`.
- `packages/sclang-rpc-cli/README.md`, `CLAUDE.md`, `docs/app.md`, `docs/architecture.md`, `docs/development.md`, and `.claude/skills/run-sc-app/SKILL.md` where it names `manifest.json`.
- `plans/roadmap.md`: decision 13, a section for this branch, and `SDK_VERSION` 12 for phase 4.

## Workflow

- Branch `feat/module-federation` from `feat/widget-entries`, in the main checkout. First, `ListAgents`, `git worktree list` and `lsof -a -d cwd -c claude -Fpn`.
- `sclang-udp.sh` at the root, in the index, is the work of the user: every commit names its paths, so that file stays out.
- I implement every step myself, on Opus 5.5 at max effort. Each step ends with its checks and one commit, which the hook checks with `yarn check`. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- In step 2, the tests come first, and fail.
- Before each build, test run or cargo run, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow with real ports, I read which processes listen on 1420, 1430, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask. I bring the window of the app to the front only after I ask you.
- `feat/widget-entries` gets no PR of its own. Once you merge #55, I rebase this branch onto `main`, and its PR carries the commits of both branches.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Then I push and open the PR against `main`, and I stop: you merge it.

## Step 0: the plans

- This plan, as `plans/module-federation.md`.
- `plans/roadmap.md`, as above.

## Step 2: the remote, the host and plugins.rs

One commit, because the hook type-checks the app against the contract, and `cargo test` compares `SDK_VERSION`.

- The tests above come first, and fail.
- `@module-federation/rsbuild-plugin` 2.9.5 in the dependencies of `sclang-rpc-cli`, and `@module-federation/runtime` 2.9.5 in those of the app. `yarn install` and `yarn --cwd plugins/example install` update both lockfiles.
- The CLI, the contract, the app, `plugins.rs`, `bridge.rs` and the driver, as above.

Checks: `yarn test` at the root, `cargo test` in `src-tauri`, `yarn --cwd plugins/example check`, and `yarn --cwd plugins/example lib`, whose `mf-manifest.json` names the four widgets.

## Step 3: the app with the real sclang

- `yarn build` at the root.
- The flows of run-sc-app with the real sclang: the smoke test with the plugins folder, and "Plugins in the page of the app". The four widgets render, and the scope draws the sine.
- The real app under `yarn tauri dev`, and a debug build with `tauri/custom-protocol`.

## Step 4: the docs

- The docs above. Then `yarn check`.

## Step 5: review and PR

- `nick-rules:reviewer` reviews the branch, code and comments. The fixes take one commit.
- I push, open the PR against `main` once #55 is in, and stop for your merge.

## Verification, in short

- Unit tests: `yarn test` at the root, which also runs the unit tests of the example. `cargo test` in `src-tauri`.
- Builds: `yarn build` at the root, and `lib` of the example: `mf-manifest.json` with `metaData.scApp`, and one expose per widget.
- Behavior: the flows of run-sc-app and the real app, on both origins, show the four widgets, loaded through `loadRemote`.

## Done

Measured on 2026-12-10, on this branch:

- Step 1: the real app loads a remote of Module Federation from the route of the plugins, on `http://localhost:1420` and on `tauri://localhost`. With `library: { type: "global", name: "__sc_app_plugin_<id>" }`, the manifest names that global in `metaData.globalName`, and the runtime follows it.
- `yarn test` passes 103 tests at the root, then the 11 of the example. `cargo test` passes its 23 tests, and `yarn build` passes.
- The `dist/lib` of the example holds the remote entry, 124 KB after the review, the JS and the CSS of four exposes, `mf-manifest.json`, `mf-stats.json` and `sclang/`. The shared modules have no file.
- The smoke test passes its 27 checks with the plugins folder. The flow "Plugins in the page of the app" passes with the real sclang: the fader goes from 440 Hz to 220 Hz, and the scope draws on 18 rows of 212.
- The real app shows the four widgets and the sine of the scope, under `yarn tauri dev`, and in a debug build with `tauri/custom-protocol`. The page reads each manifest twice: once for its checks, and once in the runtime, for the URL of the remote entry.

What changed against the text above:

- In the test process, the build loads the SDK of Module Federation before the page exists, and the SDK takes Node for its place once. So the first test of `library.test.ts` gives the runtime a plugin, `pageScripts`, that runs the remote entry as a script of the page. The page is a happy-dom `GlobalWindow` that runs scripts and loads sheets, with a virtual server on `dist/lib`.
- `mergeRslibConfig` adds a `lib` of `rslib.config.ts` to the one of the CLI, so the CLI refuses it, with a test.
- Rslib added `src/index.tsx`, the entry of the page alone, to the remote, and the build of the example stopped on its import of the sheet of `ui-components`. `pluginLibrary` now sets no entry, with a test.
- The runtime took the version 0 for each shared module of the page, and warned for each one. On 2026-12-10, the user chose real versions: `sclang-rpc` and `ui-components` export their `package.json`, and `shared.ts` reads their versions.
- Module Federation names the file of an expose after the id of its widget, and a `#` ends the path of a URL. On 2026-12-10, the user chose to restrict the ids of the widgets to letters, digits, `.`, `_` and `-`, with a test.
- The review found three bugs, which one commit fixes:
  - Rslib keys the scripts of the chunks with the name of `package.json`. In headless Chrome, two plugins of one package name loaded a lazy chunk with one key, and one of them failed with `ChunkLoadError`. The container and the keys of the chunks now take `__sc_app_plugin_<id>`. happy-dom loads these scripts one at a time, so no unit test shows the clash: the measurement in Chrome stands for it.
  - Rslib keeps the names in a library, and the remote entry held `_Users_<name>_Projects_sc_app4_node_modules_…`. The library now turns on the minifier of Rsbuild with its defaults, and a test checks that no script holds the path of the build. The remote entry of the example went from 218 KB to 124 KB.
  - A library of version 10 or older has no `mf-manifest.json`, so the app does not list it, and shows no message. The docs now say so.
- The review also found two gaps in the tests: nothing checked the prefix of the container, which now a plugin with the id `name` does, and nothing accepted a widget id with `_` and `-`.
- With the container `__sc_app_plugin_<id>`, a plugin with the id `my-plugin` builds and loads, so the reason for the rule of the ids of the plugins was gone. On 2026-12-10, the user went back to the rule of `main`: lowercase letters, digits and dashes. The host of the page is now `sc_app`, a name that no plugin id can take.
- The review also corrected the docs, the roadmap and comments that restated the docs.
