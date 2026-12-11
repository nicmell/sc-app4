# Roadmap: plugins as libraries, and a layout editor

## Context

On 2026-12-06 the user described the target of the plugins of sc-app:

1. The code of a plugin has no dependency on Module Federation. A command of the CLI `sclang-rpc-bridge`, a wrapper of Rsbuild, builds the page of the plugin alone. The result is a frontend of its own, which connects to the bridge with the options of `plugin.config.ts`. It does not start sclang.
2. Another command of the CLI builds the plugin as a library for the Tauri app. The library of each plugin goes to `plugins/<id>` in the directory of the app. A file server inside the server of the app serves it. The page of the app starts sclang through the app, with the folders of the sclang code of every plugin in its include paths. The user places the components of the libraries with a drag-and-drop editor in the style of Puck (https://puckeditor.com/).
3. `sclang-rpc-plugin` is thin now, so it merges into `sclang-rpc-bridge`.

The CLI uses the JavaScript API of Rsbuild: `createRsbuild`, at https://rsbuild.rs/api/javascript-api/core. It also uses the JavaScript API of Rslib: `createRslib`, at https://rslib.rs/api/javascript-api/core. The versions of the repo, Rsbuild 2.3.5 and Rslib 1.1.0, have both.

This file holds the target and the order of the work. Each phase gets a branch, a detailed plan in `plans/` and a PR. Each one updates `docs/`, `CLAUDE.md` and the skill run-sc-app for what it changes.

On the same day the user approved phases 1 and 2, to implement in total autonomy, each on its own branch and PR. The user accepted that a plugin in the app has no hot reload. Phases 3 and 4 wait for a later discussion. `plans/plugin-libraries.md` holds the detailed plan of phases 1 and 2.

On 2026-12-08 the Rstack CLI replaced the CLI of `sclang-rpc-bridge`: see "After phase 3" below.

On 2026-12-10 the CLI `sclang-rpc-cli` replaced the Rstack CLI in the plugins: see "After the Rstack plugins" below.

On 2026-12-10 the plugins `controls`, `displays` and `template` replaced the example: see "After Module Federation: three plugins" below.

On 2026-12-11 the user approved the plan of the layout editor, an editor of our own: see "Phase 4" below.

## The target

```mermaid
flowchart LR
  project["Project of a plugin: plugin.config.ts, rsbuild.config.ts, rslib.config.ts, bridge.config.json, src and its sclang code"]
  page[("dist/frontend: the page alone")]
  folder[("plugins in the app directory: a copy or a link of dist/lib of each plugin")]
  anybridge["A bridge: the Node bridge of sclang-rpc-cli dev or of sclang-rpc-bridge, or the bridge of the app"]
  subgraph app["Tauri app"]
    server["Server of the app: the Rust bridge, and GET /plugins/"]
    window["Window: the code editor, and the components in their layout"]
  end
  sclang["sclang"]
  project -- "sclang-rpc-cli build" --> page
  project -- "sclang-rpc-cli lib" --> folder
  page -- "WebSocket" --> anybridge
  folder --> server
  server -- "mf-manifest.json and the files of the remote" --> window
  window -- "WebSocket: the RPC" --> server
  app -- "sclang --include-path, at the request of the window" --> sclang
  server -- "UDP" --> sclang
  anybridge -- "UDP" --> sclang
```

- The project of a plugin holds `package.json`, `plugin.config.ts` and the folders of its sclang code, which `includePaths` of `plugin.config.ts` lists. It also holds `rsbuild.config.ts`, `rslib.config.ts`, `rstest.config.ts`, `bridge.config.json` and `src/`. If it wants its own template, it also holds `index.html`. It has no package of Module Federation. Its dependencies are `react`, `react-dom` and `sclang-rpc`. Its devDependencies are `sclang-rpc-cli`, Rsbuild, Rslib, Rstest, its Rsbuild plugins and TypeScript.
- The CLI `sclang-rpc-cli` runs Rsbuild and Rslib with the `rsbuild.config.ts` and the `rslib.config.ts` of the plugin. It adds `pluginBridge`, with the options of `bridge.config.json`, and builds the library from `plugin.config.ts`:
  - `sclang-rpc-cli dev`: the page alone on the dev server, next to the bridge of `pluginBridge`.
  - `sclang-rpc-cli build`: the page alone, as static files in `dist/frontend`. The page connects to the URL of the bridge that `bridge.config.json` names.
  - `sclang-rpc-cli lib`: the library, a remote of Module Federation with its `mf-manifest.json`, in `dist/lib`. `sclang-rpc-cli lib --watch` builds again at each change. No command installs it: a copy of `dist/lib` in `plugins/<id>` of an app directory does.
- The app directory is `SC_APP_DIR` in a debug build, which `yarn tauri` sets to the `appdir` of the repo. In a release build it is `~/Library/Application Support/com.nick.sc-app`, the folder of `config.json`. Each folder in its `plugins/` holds one plugin. The folders are the catalog, so the key `plugins` of `config.json` goes.
- The server of the app is the axum server of the Rust bridge. It also answers `GET /plugins/<id>/<file>` with the files of that folder. Every other request stays as now: the upgrade to the WebSocket, or 426.
- At its start, the server of the app lists the folders that hold a `mf-manifest.json`. It keeps the list in memory, and serves it at `GET /plugins/`. The page fetches the list, and loads the library of each plugin with the runtime of Module Federation. When the window loads, the app starts sclang with the include paths of each `mf-manifest.json`, as `start_sclang` does now.
- The user places the components of the plugins with the layout editor. The app saves the layout in the app directory.

## Decisions

The user approved phases 1 and 2 without a review of each decision. So I took the decisions that they need, and the others wait for their phase.

1. Taken in phase 2: the library is an ES module, and Module Federation leaves the app too.
   - An ES module that imports `react` does not load in the webview, because no import map in the page resolves the name. A library that bundles its own copies loads, but it breaks: `useSclang` reads the context of its own `sclang-rpc/react`, and throws `useSclang needs a SclangRpcProvider above the component`. So the library needs a way to share modules with the app. Module Federation is one way, and a registry is a smaller one.
   - The app fills a registry of the shared modules before the first import: `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime`, `sclang-rpc` and `sclang-rpc/react`. The build of the library maps the imports of those modules to the registry, and bundles every other dependency.
   - The contract holds the list of the shared modules. The type of the registry in the app names each one, so `tsc` refuses a missing module.
   - The host plugin, `experiments.asyncStartup`, the packages `@module-federation/*` and the check of `metaData` leave the app.
   - Phase 2 measures it before the switch. If WKWebView does not import the module from the server of the app, Module Federation stays inside the CLI, with the format `mf` of Rslib. The code of the plugin still has no Module Federation.
2. Taken in phase 2: `id` names the plugin, its folder and the prefix of the classes of its CSS Modules. `name`, the Module Federation name, goes.
3. Taken in phase 3: the key `dev` of `plugin.config.ts` becomes `bridge`, because the builds also use it, outside development.
4. Taken in phase 1: the contract goes to `sclang-rpc-bridge/plugin`, a subpath without Node imports. The page of the app imports `SDK_VERSION` from it. The entry `.` of `sclang-rpc-bridge` imports `ws` and `node:http`, which do not bundle for the browser.
5. Changed: the Node bridge stays as it is. The driver of run-sc-app serves a plugins folder itself, as a static server with CORS. That is test code, and the contract of the bridges does not change.
6. Accepted by the user: under `npm run tauri dev`, the app takes the example from `appdir/plugins/example`, a link to the `dist/lib` that `lib --watch` writes, instead of from its dev server. The route sends `Cache-Control: no-cache`, so a reload of the window takes the new build. A new plugin needs a restart of the app, because the app reads the folders at its start. Hot updates stay in the page alone.
7. Taken in phase 2: a new release app starts with no plugins. Since phase 3, a copy of its `dist/lib` in `~/Library/Application Support/com.nick.sc-app/plugins/<id>` installs a plugin.
8. Changed by the user on 2026-12-10: the editor is our own, on dnd-kit and shadcn/ui, not Puck itself. The layout keeps the shape of the slots of Puck. Before, this decision named the package `@puckeditor/core`.
9. Taken by the user on 2026-12-08: the Rstack CLI replaces the CLI of `sclang-rpc-bridge`. The package keeps the bridge, with a `dev` script of its own, and two Rsbuild plugins: `pluginBridge` for `rs dev` and `rs build`, and `pluginLibrary` for `rs lib`.
10. Taken by the user on 2026-12-10: the CLI `sclang-rpc-cli`, a workspace of its own, replaces the Rstack CLI in the plugins. It calls `createRsbuild` and `createRslib`, not `runCLI`, and adds `pluginBridge` and `pluginLibrary` itself. A plugin keeps `rsbuild.config.ts`, `rslib.config.ts` and `rstest.config.ts` in their default places, and the options of its bridge in `bridge.config.json`. The contract moves to `sclang-rpc-cli/plugin`, and `sclang-rpc-bridge` keeps only the bridge.
11. Taken by the user on 2026-12-10: `plugin.config.ts` is web code and the entry of the library, so no module is generated. Its widgets are an object keyed by their ids, and each gives its component as a function that imports its module, such as `async () => await import("./src/Freq.tsx")`. tsc checks them, with `pluginTypeCheck()` in the `rslib.config.ts` of the example. `pluginLibrary` checks only what it reads in Node, the id and the include paths. The `App.tsx` of the page alone keeps importing its components.
12. Taken by the user on 2026-12-10: each widget is an entry of its own in the library, and `manifest.json` maps the id of each widget to its entry. `pluginLibrary` finds the module of a widget with a probe in Node. The probe is a hook of `module.registerHooks`: it records the `import()` of each `component`, and loads nothing. So `plugin.config.ts` runs only in Node again. Module Federation waits: its `exposes` and its `mf-manifest.json` have the same shape, a module per widget and a manifest of their assets.
13. Taken by the user on 2026-12-10: the library of a plugin is a remote of Module Federation, which Rslib builds with `format: "mf"`. Each widget is an expose, and `mf-manifest.json` is the manifest, with our data in `metaData.scApp` through `additionalData`. The page of the app is a host with only the runtime, and gives the shared modules to the remotes. Each plugin carries the runtime of Module Federation, and `externalRuntime` waits. Later the same day, the user chose two more rules: the id of a widget holds letters, digits, `.`, `_` and `-`, and the page gives the real version of each shared module. The user first restricted the id of a plugin to an identifier. A dashed id then built and loaded with the container `__sc_app_plugin_<id>`, and the user went back to the dashes of the rule before.
14. Taken by the user on 2026-12-10: the example splits into `controls` and `displays`. `controls` holds the fader, the knob, the rocker switch and their synth, and `displays` holds the scope. A third plugin, `template`, is the empty start of a new plugin. Each plugin keeps its own copy of the code that two of them need. `~freq`, `~pan` and `~gate` keep their names, and every other name in sclang starts with the id of its plugin. The root finds the plugins in `plugins/`, so a new plugin needs no change there.
15. Taken by the user on 2026-12-11, with the plan of phase 4: a widget declares its fields and its default props in `plugin.config.ts`, as data. The layout decides where a widget goes, so the slots leave the contract. Only the app has containers. The layout lives in `layout.json`, a file of its own next to `config.json`, and the editor lays out the panel.

## Open questions

- Does the page of `rs build` also open from `file://`, without a server? That needs relative paths in the build. Nothing measures it yet.

## Order

### Phase 1: one package for the tools of a plugin

Done on 2026-12-06, in PR #23. Besides the move, `src/rsbuild.ts` of the bridge became `src/dev.ts`, and the export `./settings` went.

`sclang-rpc-plugin` merges into `sclang-rpc-bridge`, with no change of behavior.

- `src/index.ts` becomes `src/plugin.ts`, the export `sclang-rpc-bridge/plugin`.
- `src/rsbuild.ts` and `client.d.ts` move as they are, as the exports `sclang-rpc-bridge/rsbuild` and `sclang-rpc-bridge/client`. Phases 2 and 3 remove what they no longer need.
- `test/rsbuild.test.ts` moves to the tests of `sclang-rpc-bridge`.
- The workspaces, the scripts of the root, the imports of the app and of the example, and both lockfiles follow.

Checks: `npm test`, `npm run build`, and the flows of run-sc-app with the example, in the browser and in the page of the app.

It comes first because the later phases then edit only the final package, and a move without changes is quick to review.

### Phase 2: the plugins of the app as libraries in the app directory

Done on 2026-12-06, in PR #24. What changed against the text below:

- The measurement held decision 1, on both origins.
- The generated module imports every component, so the library is one file, with no chunk to load.
- `build --app` empties only `dist/app`, because Rsbuild empties any folder but `/`. With `--app-dir`, it writes over the old files. It refuses an app directory whose `plugins/<id>` holds the plugin.
- `build` without `--app` fails until phase 3, and the page alone builds to `dist/page`, next to the library in `dist/app`.

1. The server of the app serves the plugins folder: the app directory, and the route `GET /plugins/<id>/<file>`.
   - It sends the content type of each file, because WebKit refuses a module without a JavaScript type.
   - It sends CORS headers, because the page has another origin, and `Cache-Control: no-cache`.
   - It refuses a path outside the folder.
2. Measure, before the switch: the page of the app imports an ES module from the route. First in the window of `npm run tauri dev`, with the origin `http://localhost:1420`. Then in a debug build with the feature `tauri/custom-protocol`, with the origin `tauri://localhost`, as in a release build. The result decides decision 1.
3. The CLI: `build --app`, with `createRslib`. The generated module of the definition is the entry of the library. The CSS goes into the JS, so the app needs no list of CSS files. `manifest.json` holds `id`, `sdkVersion` and the entry.
4. The switch. `SDK_VERSION` becomes 4.
   - The page: the registry, an `import()` of each library, and the check of the manifest. `evaluateMains` and `PluginSlot` stay.
   - The app: the list of the plugins as `{ id, url }`, in the order of the ids. The key `plugins` of `config.json` and `default_plugins` go. So does the item of `TODO.md` about the catalog of a debug build in the configuration of the release app.
   - The example: `pluginSclangRpc` stops adding Module Federation, and the example drops its packages of Module Federation. Its `rsbuild.config.ts` keeps the page alone until phase 3.
   - The workflows: `npm run dev:tauri` builds the example once into `appdir/plugins/example`, then watches it. The build of the app stops copying the example. The driver of run-sc-app serves a plugins folder itself.
5. The docs.

Checks: `cargo test` for the route (a file, a 404, a path with `..`, the headers), `npm test`, `npm run build`, and the flows of run-sc-app. Also the real app, in a debug build and in a build with `tauri/custom-protocol`: the slider of the example comes from `appdir/plugins/example`, after the app evaluated its main.

It comes second because its measurement can change the design, and the page alone does not depend on it.

### Phase 3: the commands of the CLI

Done on 2026-12-06, in PR #25. The measurement of the server bundle held, and the review added two rules: `NODE_ENV` comes before the configuration, and `build --frontend-only` removes an old `dist/server`.

On 2026-12-06 the user replaced the first version of this phase. `plans/cli-commands.md` holds its plan:

- `build --app` becomes `lib`, with `--watch`, and no option that installs the library.
- `build` builds the page alone and its server: one bundle of the Node bridge, with `ws`, that also serves the page. `build --frontend-only` builds only the page.
- `dev --no-bridge` becomes `dev --frontend-only`.
- The plugin keeps its `rsbuild.config.ts`, which the CLI loads, as `dev` does.
- The key `dev` of `plugin.config.ts` becomes `bridge`.

### After phase 3: the Rstack plugins

On 2026-12-08 the user reverted `main` to PR #29, to go on in smaller steps. `plans/rstack-plugins.md` holds the plan of the branch `refactor/rstack-plugins`:

- The example runs `rs dev`, `rs build` and `rs lib`, with its `rstack.config.ts`.
- `sclang-rpc-bridge` keeps the bridge, in `src/bridge`, and the Rsbuild plugins `pluginBridge` and `pluginLibrary`, in `src/rstack`. The CLI goes.
- The options of the bridge leave `plugin.config.ts` for `pluginBridge`. The build of the page builds no server.

The review of the branch changed two things against its plan. `pluginBridge` starts the bridge in `onAfterStartDevServer`, so a start that fails leaves no bridge on the port. `pluginLibrary` turns off `autoExternal`, so the library bundles every dependency outside the shared modules.

### After the Rstack plugins: sclang-rpc-cli

On 2026-12-10 the user asked for the CLI `sclang-rpc-cli`, decision 10. `plans/sclang-rpc-cli.md` holds the plan of the branch `feat/sclang-rpc-cli`:

- The example runs `sclang-rpc-cli dev`, `build` and `lib`, with its `rsbuild.config.ts`, `rslib.config.ts` and `bridge.config.json`. Its tests run on Rstest, with its `rstest.config.ts`. `rstack` leaves it.
- `sclang-rpc-cli` holds the commands, the Rsbuild plugins `pluginBridge` and `pluginLibrary`, and the contract. `sclang-rpc-bridge` keeps only the bridge.

### After sclang-rpc-cli: plugin.config.ts as the entry of the library

On 2026-12-10 the user asked to declare the components in `plugin.config.ts` as imports, decision 11. `plans/plugin-config-entry.md` holds the plan of the branch `refactor/plugin-config-entry`:

- `plugin.config.ts` is the entry of the library, and the app loads its default export. The generated module goes.
- `widgets` is an object keyed by the id of the widget. A widget gives its component as a function that imports its module, and `load` leaves the contract.
- tsc checks the widgets, and `pluginLibrary` checks only the id and the include paths.
- `SDK_VERSION` becomes 9.

### After plugin.config.ts as the entry: one entry per widget

On 2026-12-10 the user asked for the widgets of a plugin in bundles of their own, decision 12. `plans/widget-entries.md` holds the plan of the branch `feat/widget-entries`:

- `pluginLibrary` finds the module of each widget with a probe in Node, and builds one entry per widget, with shared chunks.
- `manifest.json` names each widget, with its slot, its title and its entry. The library has no default export. When a slot first shows a widget, the app imports its entry.
- `SDK_VERSION` becomes 10.

### After one entry per widget: Module Federation

On 2026-12-10 the user asked for the library as a remote of Module Federation, decision 13. `plans/module-federation.md` holds the plan of the branch `feat/module-federation`:

- `sclang-rpc-cli lib` builds the library with Rslib `format: "mf"` and `pluginModuleFederation`. Each widget is an expose, and the shared modules have `import: false`.
- `mf-manifest.json` replaces `manifest.json`, with `metaData.scApp`. The page registers each plugin with `registerRemotes`, and loads a widget with `loadRemote`.
- `SDK_VERSION` becomes 11.

### After Module Federation: three plugins

On 2026-12-10 the user asked to split the example, decision 14. `plans/split-example.md` holds the plan of the branch `refactor/split-example`:

- `plugins/controls` holds the controls and their synth, and `plugins/displays` the scope. `plugins/template` holds the smallest plugin that builds and loads.
- The scripts of the root run in every plugin of `plugins/`. `yarn dev:tauri` links each one into `appdir/plugins`, and removes the link of a plugin that left.
- `SDK_VERSION` stays 11.

### Phase 4: the layout editor

On 2026-12-11 the user approved its plan, decisions 8 and 15. `plans/layout-editor.md` holds the plan of the branch `feat/layout-editor`:

- A widget takes its fields and its default props from `plugin.config.ts`, and its slot goes. `SDK_VERSION` becomes 12.
- The page renders the panel from a layout: a tree in the shape of the slots of Puck, with the elements Grid, Flex and Section of the app. An edit mode shows the palette, which lists the widgets of every plugin as `<plugin id>/<widget id>`, and the inspector of the selected element.
- The app saves the layout in `layout.json` and the text of the editor in `snippet.scd`, next to `config.json`.
- `controls` holds a knob, a fader and a rocker switch for any ~variable, and its class `ControlsSine` goes. `displays` gives its scope the arguments of `Server:scope` as fields.

## Risks

- The window of a release build has the origin `tauri://localhost`, and the server of the app is `http://127.0.0.1`. No measurement in the repo shows a fetch or an import from there. Phase 2 measures it before the switch.
- The sclang code of all the plugins runs in one interpreter. Two plugins that both use `~freq` take each other's value. Rule for authors, as for the CSS: names in sclang start with the id of the plugin. Phase 2 adds the rule to `docs/plugins.md`.
- While the app runs, the route lets any page of the browser read the files of the plugins. This is less than the WebSocket allows, which `docs/bridge.md` warns about.
