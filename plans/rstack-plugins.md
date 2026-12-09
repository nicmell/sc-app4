# Plan: Rstack plugins instead of the CLI

## Context

On 2026-12-08 the user reverted `main` to PR #29, to go on in smaller steps. The first step removes the CLI of `sclang-rpc-bridge`. The example plugin then runs on the Rstack CLI (`rs`, the package `rstack`, https://rstack.rs/guide/quick-start), with three scripts:

```json
{ "dev": "rs dev", "build": "rs build", "lib": "rs lib" }
```

- `rs dev` runs the dev server of the page alone. The Rsbuild plugin `sclang-rpc-bridge:bridge` starts the bridge, with its options as parameters. The bridge serves no files: Rsbuild serves the page.
- `rs build` builds only the page alone: its assets and its `index.html`. It builds no server.
- `rs lib` builds the library for the app. A new plugin reads `plugin.config.ts`, generates the entry module of the library, and emits its `manifest.json`.
- `sclang-rpc-bridge` holds two parts, the Rstack plugins and the bridge. The package has a `dev` and a `build` script for the bridge itself.

The user accepted my defaults:

- `build` of the package builds it with Rslib, as now. `dev` runs the bridge alone from the TypeScript sources, with `node --watch`.
- `@rsbuild/plugin-type-check` replaces the `tsc` of the old build of the example.
- `npm run sclang` stays, without the CLI.
- The file keeps its name, `plugin.config.ts`.

Measured on 2026-12-08, with `rstack` 0.9.5, Rsbuild 2.3.6 and Rslib 1.1.0, in the scratchpad:

- `rs dev`, `rs build` and `rs preview` run the Rsbuild CLI, and `rs lib` runs the Rslib CLI. Each gets a configuration module that returns `define.app()` or `define.lib()` of `rstack.config.ts`. So the plugins are plain Rsbuild plugins, and Rsbuild reads no `rsbuild.config.ts`.
- An Rsbuild plugin in `define.lib()` builds the library, with its `manifest.json`. The plugin sets the entry, the externals of the shared modules, the injected CSS, the class prefix and `dist/lib`.
- With `react` in `dependencies`, no bare `import "react"` stays. The externals of the plugin replace the `autoExternal` of Rslib.
- `import main from "./main.scd?raw"` fails with "module has no exports". The plugin keeps the `asset/source` rule of today.
- `rstack` 0.10.0 and 0.10.1 are less than 7 days old, so the example pins 0.9.5. It needs `@rsbuild/core ~2.3.4` and `@rslib/core ~1.1.0`, which the pinned 2.3.5 and 1.1.0 satisfy.

One change from my proposal: `define.lib()` of the example names `output.target: "web"`. Rslib puts the Rspack target and the module IDs of a `node` library in `tools.rspack`. Rsbuild applies `tools.rspack` after every `modifyRspackConfig` hook of the plugins. So a plugin can switch the Rsbuild target, but Rspack stays on `node`, with named module IDs. The rslib-best-practices skill also asks for `output.target: "web"` in a component library. `pluginLibrary` checks it, and names the fix in its error.

## The example after this branch

`rstack.config.ts` replaces `rsbuild.config.ts`:

```ts
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginTypeCheck } from "@rsbuild/plugin-type-check";
import { define } from "rstack";
import { pluginBridge, pluginLibrary } from "sclang-rpc-bridge/rstack";

define.app({
  plugins: [
    pluginReact(),
    pluginTypeCheck(),
    pluginBridge({ sclang: "127.0.0.1:57120", wsPort: 57131 }),
  ],
  html: { template: "./index.html" },
  server: { port: 3001, strictPort: true },
  output: { distPath: { root: "dist/frontend" } },
  tools: { rspack: { resolve: { symlinks: false } } },
});

define.lib({
  output: { target: "web" },
  plugins: [pluginReact(), pluginLibrary()],
});
```

- `rs build` and `rs lib` both empty their output folder first. So the page goes to `dist/frontend`, and the library to `dist/lib`, where `appdir/plugins/example` points.
- `plugin.config.ts` loses `bridge`. `SCLANG_RPC_URL` comes from the `wsPort` of `pluginBridge`.
- `rs preview` serves `dist/frontend` on 3001, without a bridge. `npm run dev -w sclang-rpc-bridge` runs one next to it.
- `dev --frontend-only` has no replacement. While the app holds 57131, `rs dev` stops with `EADDRINUSE`.

## The package after this branch

```
src/plugin.ts          the contract, with no Node imports: sclang-rpc-bridge/plugin
src/bridge/bridge.ts   startBridge, without files and sirv: the export "."
src/bridge/settings.ts DEFAULT_SETTINGS, resolveSettings, parseAddress
src/bridge/log.ts      logBridge, the lines of the bridge, for the plugin and the server
src/bridge/server.ts   the bridge alone: --sclang host:port and --ws-port, both optional
src/rstack/index.ts    pluginBridge and pluginLibrary: sclang-rpc-bridge/rstack
src/rstack/bridge.ts   pluginBridge
src/rstack/library.ts  pluginLibrary
src/rstack/config.ts   loadPlugin and checkPlugin of plugin.config.ts
src/rstack/definition.ts writeDefinition, the generated module ./plugin
client.d.ts            SCLANG_RPC_URL: sclang-rpc-bridge/client
```

- Scripts: `dev` is `node --watch --conditions=source src/bridge/server.ts`. `build` is `rslib build`, as now. `check` and `test` stay, with the tests in `test/bridge/` and `test/rstack/`.
- No `bin`, and no export `./rsbuild`. `sirv` goes. `@rslib/core` becomes a devDependency, because only the build of the package and the tests use it. `@rsbuild/core` stays a peer.
- `pluginBridge(options)`, named `sclang-rpc-bridge:bridge`:
  - It checks the options with `resolveSettings` when it is called, and an error starts with `pluginBridge:`.
  - It defines `SCLANG_RPC_URL` with `modifyRsbuildConfig`.
  - It starts the bridge in `onBeforeStartDevServer`, and closes it in `onCloseDevServer`. It imports `src/bridge/bridge.ts` only there, so `rs build` and `rs lib` do not load `ws`.
  - It logs the lines of `logBridge` with `api.logger`.
  - Under Rslib it throws, with a message that it goes in `define.app`.
- `pluginLibrary()`, named `sclang-rpc-bridge:lib`:
  - In its async `setup`, it reads `plugin.config.ts` at `api.context.rootPath` with `loadPlugin`, and writes the module `./plugin` with `writeDefinition`.
  - With `modifyEnvironmentConfig`, it sets the entry to that module and `output.externals` to the shared modules of the registry. It also sets `injectStyles`, the class prefix, `distPath` `dist/lib` and `filename.js` `[name].js`.
  - `cleanDistPath` becomes `{ enable: true, keep: [index.js, manifest.json] }`. A build removes the other files of `dist/lib`, but the two files that the app reads stay until the build writes over them. This replaces `cleanDistPath: !watch`, because a plugin does not know whether Rslib watches.
  - It adds the `asset/source` rule of `.scd` with `modifyBundlerChain`, and emits `manifest.json` with `processAssets`.
  - Outside Rslib it throws, and so it does without `output.target: "web"`.
- `checkPlugin` refuses the keys `bridge` and `dev`, with "the bridge is now an option of pluginBridge in rstack.config.ts". `readSettings`, `settingsOf` and `Plugin.settings` go.
- I reuse as they are: `startBridge`, `resolveSettings`, `parseAddress`, `checkPlugin`, `loadPlugin`, `localIdentName`, `writeDefinition`, and the manifest plugin of `src/library.ts`.

## Workflow

- Branch `refactor/rstack-plugins`, from `main`, already created. I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit, then a report of a few lines, and I go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- Your uncommitted change of `src/main.tsx` stays out of my commits. I stage files by name.
- Before each build or test run, I read `ps` and `memory_pressure -Q`. I time it with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow with real ports, I read which processes listen on 1420, 1430, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- I do not start the Tauri window. `npm run dev:tauri` alone, and the flow of the plugins in the page of the app, check the parts that change.
- The smoke test of run-sc-app has one known failure, `status bar shows a gone sclang`, which `TODO.md` describes. "The smoke test passes" means every other check.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Then I push and open the PR, and I stop: you merge it.
- At the end, I remove the JS and TS build outputs, and the memory `bin-link-after-cleanup.md`, whose bin goes.

## Step 0: the plans

- This plan, as `plans/rstack-plugins.md`.
- `plans/roadmap.md`: the target follows the commands of `rs`, and a section for this branch goes before phase 4.

## Step 1: the bridge part of the package

- `src/bridge.ts` and `src/settings.ts` move to `src/bridge/`. `logBridge` moves from `src/cli.ts` to `src/bridge/log.ts`.
- `src/bridge/server.ts`: the command `bridge` of the CLI, with flags instead of `plugin.config.ts`. An unknown flag gives the usage and exits with 2. An error gives one line and exits with 1. SIGINT and SIGTERM close the bridge.
- `package.json`: the script `dev`, and the export `.` on `src/bridge/bridge.ts`.
- The tests of the bridge move to `test/bridge/`. `test/bridge/server.test.ts` takes the two tests of `bridge` from `test/cli.test.ts`, plus one for an unknown flag. The glob of `test` becomes `test/**/*.test.ts`.
- The CLI keeps working, with the new paths. `files` and `sirv` stay until step 4, because the `build` of the CLI uses them.

Checks: `npm run check` and `npm test` in the package. `npm run build` there writes `dist/bridge/`. `npm run dev` there answers 426 on 57131, and starts again after a change of a source file.

## Step 2: the Rstack plugins

- `src/config.ts` and `src/definition.ts` move to `src/rstack/`. The files of the CLI import them from there until step 4.
- `src/rstack/bridge.ts`, `src/rstack/library.ts` and `src/rstack/index.ts`, as above, and the export `./rstack`.
- `test/rstack/bridge.test.ts`:
  - `SCLANG_RPC_URL` comes from `wsPort`, or from the default.
  - The bridge listens while the dev server runs, and its port is free after the close.
  - A second dev server, with a new plugin, takes the same port after the first closed, as in a restart.
  - A build starts no bridge.
  - Options that are not valid throw, and so does the plugin under Rslib.
- `test/rstack/library.test.ts`, with `createRslib` and a plugin whose `package.json` has `react` in `dependencies` and no `"type": "module"`:
  - The library is one `index.js`, with its CSS and the classes with the prefix. It takes the shared modules from the registry, holds the text of `main.scd`, and comes with its `manifest.json`.
  - A build removes the other files of `dist/lib`. `index.js` and `manifest.json` stay until it writes over them, also in a watch build.
  - These give an error with its fix or its path: no `output.target: "web"`, no `plugin.config.ts`, a configuration that is not valid, and the plugin outside Rslib.
- `test/config.test.ts` and `test/definition.test.ts` move to `test/rstack/`.

Checks: `npm run check`, `npm test` and `npm run build` in the package. In `dist/rstack/bridge.js`, the lazy import names `../bridge/bridge.js`. If Rslib does not rewrite it, the import becomes static.

## Step 3: the example on Rstack

- `plugins/example`:
  - `rstack@0.9.5` and `@rsbuild/plugin-type-check@1.6.1` join the devDependencies, with its `package-lock.json`.
  - `rstack.config.ts` as above. `rsbuild.config.ts` goes. The scripts are `rs dev`, `rs build` and `rs lib`.
  - `tsconfig.json` includes `rstack.config.ts`. `plugin.config.ts` loses `bridge`.
- Root `package.json`:
  - `build` also runs the `lib` of the example, which its old `build` did.
  - `sclang` becomes `cd plugins/example && SCLANG_RPC_PORT=57120 exec "${SCLANG:-/Applications/SuperCollider.app/Contents/MacOS/sclang}" -i rpc -u 57120`. That is simpler than `scripts/sclang.mjs`, and needs no build of the packages.
- `scripts/dev-tauri.mjs`: its `lib` and `lib -- --watch` now run `rs lib`. Only a comment changes.
- `.claude/skills/run-sc-app/app.sh`: `stop` kills the watch build of `rs lib`. I measure its command line first.

Checks:

- `npm --prefix plugins/example run build` gives `dist/frontend`. A type error that I add makes it fail, then I remove it.
- `npm --prefix plugins/example run lib` gives `dist/lib`. Its `index.js` takes the same shared modules, prefix and text of `main.scd` as the `lib` of the CLI.
- `rs lib --watch` builds again after a change of `src/Slider.tsx`.
- `npm run build` and `npm test` at the root.
- Under `npm run dev:plugin`:
  - The bridge answers 426 on 57131.
  - A change of `wsPort` in `rstack.config.ts` restarts the dev server, with the bridge on the new port and the old port free.
  - With 57131 held, `rs dev` stops with `EADDRINUSE`.
- `npm run dev:tauri` alone links `appdir/plugins/example`, builds the library once, then watches it.

## Step 4: the CLI goes

- `src/cli.ts`, `command.ts`, `dev.ts`, `build.ts`, `library.ts`, `page.ts`, `rsbuild.ts` and `sclang.ts` go, with their tests: `cli`, `command`, `build`, `library` and `rsbuild`.
- `startBridge` loses `files`, and `sirv` goes, with the five tests of the files.
- `src/rstack/config.ts` refuses `bridge` and `dev`, and loses `readSettings` and `settingsOf`. `PluginConfig` loses `bridge`.
- `package.json`: no `bin`, no `./rsbuild`, `@rslib/core` in the devDependencies, a new description. `npm install` updates the root `package-lock.json`.

Checks: `npm run check`, `npm test` and `npm run build` in the package, then `npm run build` and `npm test` at the root.

## Step 5: the docs and the skill

- `packages/sclang-rpc-bridge/README.md`: the two parts, the two plugins in `rstack.config.ts`, and the scripts of the package.
- `docs/plugins.md`:
  - The packages, `plugin.config.ts` and the generated module follow the new files.
  - The library becomes `pluginLibrary` under `rs lib`. `define.lib()` holds `output.target: "web"` and what the components need, such as `pluginReact`. The plugin owns the entry, the externals, the CSS, the prefix and the folder.
  - "The page alone and its server" becomes "The page alone", with `rs dev`, `rs build` and `rs preview`. "Write a plugin" follows the new example.
- `docs/bridge.md`: the Node bridge serves no files, and every request without an upgrade gets 426. `docs/development.md` and `docs/architecture.md`: `rs` instead of the CLI, the ports and the builds.
- `CLAUDE.md`: the commands and where things are. `npm run dev -w sclang-rpc-bridge` joins the commands, and no bin of a CLI remains.
- `.claude/skills/run-sc-app/SKILL.md`:
  - The bridge alone comes from `npm run dev -w sclang-rpc-bridge`, sclang from `npm run sclang`, and the library from `npm --prefix plugins/example run lib`.
  - "The built page with its server" becomes `rs build`, then `rs preview` with the bridge alone.
  - The counts of the tests follow.

Checks: the flows of run-sc-app with the new commands: the smoke test, "Editor against the real sclang", "Plugin in the browser", "Plugins in the page of the app, with the real sclang", and the built page.

## Step 6: review and PR

- `nick-rules:reviewer` reviews the branch, code and comments. The fixes take one commit.
- I push, open the PR, and stop for your merge.

## Verification, in short

- Unit tests: `npm test` at the root, which runs the tests of the package, with the new ones for both plugins and for the server.
- Builds: `npm run build` at the root runs the type checks, the packages, `rs build` and `rs lib` of the example, and the app.
- Behavior: `rs dev` with the bridge and its restart, `rs lib --watch` under `npm run dev:tauri`, and the run-sc-app flows with the real sclang. The quark must be installed, with `npm run quark:install`.
