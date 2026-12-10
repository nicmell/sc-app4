# Plan: one entry per widget, resolved by id through the manifest

## Context

On 2026-12-10 the user asked for the widgets of a plugin in bundles of their own, so that the app loads only the widgets that it shows. `plugin.config.ts` becomes the manifest that resolves a widget by its id to its entry. It prepares phase 4: the layout shows only the widgets that the user places, and the palette reads the widgets of every plugin from the manifests, without the code of the plugins. The user set Module Federation aside for now.

Measured on 2026-12-10, in a scratch copy of the example (Node 24.18, Rsbuild 2.3.5, Rslib 1.1.0):

- `module.registerHooks` of Node catches the `import()` inside each `component` function of `plugin.config.ts`. It records the specifier, such as `./src/Freq.tsx`, and answers a stub, so no component loads in Node. It works with a plain `import()` of the file and through the `loadConfig` of Rsbuild, which the CLI uses.
- Rslib with one entry per widget gives one file each: Freq 1.4 KB, Pan 1.2 KB, Gate 1.0 KB, Scope 22 KB. Shared chunks hold the code that widgets share: `useControlBus` is in one chunk. Imported one after the other from a folder without `node_modules`, Freq and Pan give their components, and the CSS Module that they share puts one style in the page.
- Without the id of the plugin in the hash, two plugins built apart give `.root` of `src/Slider.module.css` the same class, `root-ZCWSiI`. So the prefix of the classes stays.
- Today the panel shows every widget of every plugin. So the app loads every entry, and the gain comes with the layout of phase 4.

## The contract after this branch

`packages/sclang-rpc-cli/src/plugin.ts`:

```ts
export const SDK_VERSION = 10;

/** A widget in the manifest.json of a library. */
export interface ManifestWidget {
  slot: SlotId;
  title: string;
  /** The path of the ES module of the widget, relative to the manifest. Its default export is the component. */
  entry: string;
}

export interface PluginManifest {
  id: string;
  sdkVersion: number;
  includePaths: string[];
  /** The widgets, by their ids, in the order of plugin.config.ts. */
  widgets: Record<string, ManifestWidget>;
}
```

- `PluginManifest` loses `entry`: the library has no default export any more.
- `WidgetId`, `Widget`, `PluginConfig` and `definePlugin` stay, for `plugin.config.ts`.
- `isPluginConfig` goes, because the app no longer imports the configuration.

## The CLI after this branch

- `src/plugin-config.ts`: `loadPlugin` loads the file with `loader: "native"`. Through jiti, the fallback of `loader: "auto"`, an `import()` goes past the hooks of Node, and the probe would find no module. With `erasableSyntaxOnly` in the tsconfig, Node 24 runs the file as it is. `loadPlugin` also gives the widgets as `plugin.config.ts` holds them, for `pluginLibrary`. `sclang-rpc-cli sclang` reads only `includePaths`, and runs no probe.
- A new module, `src/widgets.ts`, holds the probe. For each widget, it calls `component` under a hook of `module.registerHooks`. The hook records each specifier that the file `plugin.config.ts` imports, and answers a stub. It gives `{ id, slot, title, module }` for each widget. It throws, with the path of the file and the id of the widget, when `widgets` is not an object, when `component` is not a function, or when the function imports anything other than exactly one module from the file itself. Step 1 measures whether the object that `registerHooks` returns can remove the hook. If not, the module registers one hook per process, which acts only during a probe.
- `src/rsbuild/library.ts`:
  - The entries are one per widget, `widget-0`, `widget-1` and so on, in the order of `widgets`, each with the module of its widget. Names from the index need no rule on the characters of an id: an id such as `a#b` would break the URL of a file named after it. The manifest maps each id to its file.
  - `asyncChunks: false` goes. A widget can split its own code with `import()`.
  - `manifest.json` holds `id`, `sdkVersion`, `includePaths` and `widgets`, each with `slot`, `title` and `entry`.
  - The clean-up changes. A build no longer empties `dist/lib` at its start, and a build that fails removes nothing, so the entries keep the chunks that they import. After a build that succeeds, `pluginLibrary` removes from `dist/lib` every file that the build did not emit, from the stats of `onAfterBuild`. That covers the old chunks and the classes that left the plugin, which `prune` handles today. Step 1 measures that the stats of a build under `--watch` list the copies of the include paths. If they do not, `prune` stays for them.
  - Step 1 measures a plugin without widgets. If Rslib refuses a build without an entry, `pluginLibrary` stops with an error that names the cause.
- `src/rsbuild/definition.ts` stays gone.

## The app after this branch

- `src/plugins/manifest.ts`: `checkManifest` checks `widgets`: an object, whose widgets each have a slot of `SLOTS`, a title and an entry. It gives each widget with the URL of its entry, in the folder of the plugin.
- `src/plugins/load.ts`: `loadPlugin` reads the manifest, and imports nothing. `LoadedPlugin` becomes `{ entry, widgets }`. Each widget is a `Widget` of the contract, whose `component` is `async () => await import(url)`. `shareModules()` still runs before the first import of a widget.
- `src/plugins/PluginSlot.tsx`: it renders `plugin.widgets` instead of `plugin.config.widgets`. The `lazy` of each widget imports its entry when the slot first shows it. A module without a default export fails in the place of its widget, as an error of its load does today.
- `src-tauri/src/plugins.rs`: `SDK_VERSION` 10. A manifest gives its include paths when it has the version and the id of its folder, and a `widgets` that is an object, instead of a non-empty `entry`. So the app and the page still accept the same manifests.

## The example after this branch

Nothing changes in `plugins/example`. `plugin.config.ts`, `App.tsx`, `rslib.config.ts` with `pluginTypeCheck()`, and the two tsconfigs stay. `plugin.config.ts` now runs only in Node, so the library and the page alone bundle no code of `sclang-rpc-cli`.

## Effects

- Under `lib --watch`, a change of `plugin.config.ts` needs a new start again, as on `main`: the probe and the manifest happen at the start. A change of a component builds the library again.
- Each entry puts the CSS of its widget in `document.head` when it loads, through `injectStyles`. Attaching that CSS to a shadow root or to the iframe of Puck needs it as files, listed in the manifest. That waits for phase 4.

## Tests

Each changed or new test names its bug.

- `packages/sclang-rpc-cli/test/library.test.ts`:
  - Changed, the first test: "each widget of the manifest renders from its own entry, with the React of the page, its own dependency and its CSS". The plugin gets two widgets that export the same module `shared.ts`. The test reads `manifest.json`, imports both entries from a folder without `node_modules`, renders one, and checks that both see one instance of `shared`. Bugs: the manifest names a wrong file, or a module that two widgets import runs twice, and its state splits between them. The assertion of one `index.js` goes.
  - New: "a widget whose component imports no module of its own stops the build, with its id". Bug: the widget gets no entry, and the app shows nothing for it, with no message.
  - Changed, the second test: "a build that fails leaves dist/lib as it was". Bug: the clean-up at the start removes the chunks that the old entries import, and the widgets of the app fail until a build succeeds.
  - Changed, the third test: "a build that succeeds removes from dist/lib what it did not emit: an old chunk, and a class that left the plugin". Bugs: sclang compiles an old class, and `dist/lib` grows at each build under `--watch`.
  - The test of the watch build stays. It also covers a class that a build under `--watch` copies again.
- `src/plugins/manifest.test.ts`:
  - Changed: "the manifest gives the URL of each widget, in the folder of the plugin". Bug: the app imports the entry from a wrong URL.
  - Changed: "a manifest without widgets, or with a widget without an entry, is an error". Bug: the app imports `undefined`.
  - The tests of the version and the id keep their bugs, with the new manifest in their fixtures.
- `src/plugins/PluginSlot.test.tsx`: the fixtures become `{ entry, widgets }`. The bugs do not change.
- `src-tauri/src/plugins.rs`: the fixtures get `"widgets": {}`. The case of an empty `entry` becomes a manifest whose `widgets` is not an object. Bug: the app gives sclang the include paths of a plugin that the page refuses.
- `plugin-config.test.ts` and `cli.test.ts` do not change.

## Docs

- `docs/plugins.md`:
  - The introduction: each widget is an ES module of its own, and the manifest names them.
  - The sentence on `sclang-rpc-cli` as a devDependency: no code of it runs in the page again.
  - "plugin.config.ts": the file runs in Node only. `pluginLibrary` calls each `component` there, with a hook that records the path that it imports and loads nothing. A `component` imports its module directly, from `plugin.config.ts`.
  - "The default export of the library" becomes "The manifest": `PluginManifest` and `ManifestWidget`.
  - "The library": the entries and the shared chunks, the clean-up, and `lib --watch`.
  - "Loading": the page reads the manifest, and imports the entry of a widget when the slot first shows it.
- `docs/app.md`: the line of the diagram that imports `index.js`.
- `packages/sclang-rpc-cli/README.md`: `src/widgets.ts`, and the section `pluginLibrary`.
- `CLAUDE.md`: the items "Configuration of a plugin" and "Plugins".
- `docs/development.md`: a change of `plugin.config.ts` under `yarn tauri dev` needs a new start again.
- `plans/roadmap.md`: decision 12, a section for this branch before phase 4, and `SDK_VERSION` 11 for phase 4.

## Workflow

- Branch `feat/widget-entries` from `refactor/plugin-config-entry`, in the main checkout, as for PR #55. First, `ListAgents`, `git worktree list` and `lsof -a -d cwd -c claude -Fpn` show the other sessions in the checkout. Once you merge #55, I rebase the branch onto `main`. Its PR goes against `main`.
- I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit, which the hook checks with `yarn check`. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- In step 1, the tests come first, and fail.
- Before each build, test run or cargo run, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow with real ports, I read which processes listen on 1420, 1430, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Then I push and open the PR, and I stop: you merge it.

## Step 0: the plans

- This plan, as `plans/widget-entries.md`.
- `plans/roadmap.md`, as above.

## Step 1: the entries, the manifest, the app and plugins.rs

One commit, because the hook type-checks the app against the contract, and `cargo test` compares `SDK_VERSION`.

- The tests above come first, and fail.
- The measurements above: removing the hook, the stats of a build under `--watch`, a plugin without widgets, a build that fails and `onAfterBuild`.
- The contract, the CLI, the app and `plugins.rs`, as above.

Checks:

- `yarn test` at the root, `cargo test` in `src-tauri`, and `yarn --cwd plugins/example check`.
- `yarn --cwd plugins/example lib`: `manifest.json` names the four widgets, each with its own entry, and each entry exists.

## Step 2: the app with the real sclang

Checks:

- `yarn build` at the root.
- The flows of run-sc-app with the real sclang: the smoke test with the plugins folder, and "Plugins in the page of the app". The page shows the four widgets from their entries, and the scope draws the sine.
- The real app under `yarn tauri dev`. A widget entry imports its chunks from the route of the plugins, on the origin `http://localhost:1420`. Then a debug build with the feature `tauri/custom-protocol`, on the origin `tauri://localhost` of a release build, as in phase 2.

## Step 3: the docs

- The docs above. Then `yarn check`.

## Step 4: review and PR

- `nick-rules:reviewer` reviews the branch, code and comments. The fixes take one commit.
- I push, open the PR against `main`, and stop for your merge.

## Verification, in short

- Unit tests: `yarn test` at the root, which also runs the unit tests of the example. `cargo test` in `src-tauri`.
- Builds: `yarn build` at the root, and `lib` of the example: one entry per widget in `dist/lib`, named by `manifest.json`.
- Behavior: a failed build keeps `dist/lib`, and a build that succeeds removes what it did not emit. The flows of run-sc-app and the real app show the four widgets from their entries.

## Done

Measured on 2026-12-10, on this branch:

- `yarn test` passes 101 tests at the root, 26 of them of `sclang-rpc-cli`, then the 11 of the example. `cargo test` passes its 23 tests, and `yarn build` passes.
- The `dist/lib` of the example holds `widget-0.js` to `widget-3.js`, `runtime.js`, two shared chunks, `manifest.json` and `sclang/`. The four entries load in one page.
- The smoke test passes its 27 checks with the plugins folder. The flow "Plugins in the page of the app" passes with the real sclang, and the scope draws on 18 rows.
- The real app shows the four widgets from their entries, under `yarn tauri dev`, and in a debug build with `tauri/custom-protocol`.

What changed against the text above:

- Step 1 found two bugs:
  - The probe compared the URL of the file as given, but Node names a module by its real path: on macOS, `/var` is a link to `/private/var`. The probe now compares with the real path.
  - With a runtime for each entry, the Scope of the example failed with `modules[moduleId] is not a function`. `pluginLibrary` sets `optimization.runtimeChunk: "single"`. In the first test of `library.test.ts`, each widget gets a CSS Module, which reproduces the bug.
- `module.registerHooks` is experimental in Node 24, so a comment turns off `node/no-unsupported-features/node-builtins` for its import, with the reason. Measured: through jiti, the hook misses the `import()` of a `component`, and jiti fails on the JSX of `Freq.tsx`.
- `pluginLibrary` also checks the slot, the title and the `component` of each widget in Node, because it writes them into the manifest.
- The review found one bug and five gaps, which one commit fixes:
  - After a file changed only the case of its name, the build removed its copy. On macOS, the build writes into the old file, which keeps the old name. The clean-up now compares the files by device and inode, and a test of `library.test.ts` reproduces the bug.
  - The page refuses a manifest with a widget that is not valid, but `plugins.rs` checks only that `widgets` is an object. Such a plugin still gives sclang its include paths, and the docs now say so. Step 1 had said that the app and the page accept the same manifests.
  - The first test of `library.test.ts` renders both widgets, so a manifest that names one entry twice fails it.
  - Node needs the extension of a relative import in `plugin.config.ts`, as `docs/plugins.md` now says.
  - The skill already said that WebKit does not paint a covered window, and that `front` waits for the consent of the user. The line that step 3 added goes.
  - Paths and words in `CLAUDE.md`, `docs/plugins.md`, `docs/development.md` and a comment of `library.test.ts`.
