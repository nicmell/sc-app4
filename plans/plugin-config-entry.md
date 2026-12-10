# Plan: plugin.config.ts as the entry of the library

## Context

On 2026-12-10 the user asked to declare the component of a widget in `plugin.config.ts` as an import, and to keep the name `load` free in the contract for later. After the investigation, the user took these decisions:

- A widget gives its component as a function that imports its module. The type takes any such function, `() => import("./src/Freq.tsx")` too. The example writes `async () => await import("./src/Freq.tsx")`, because the rslint rules `promise-function-async` and `return-await: "always"` of this repository refuse the short form. `load` leaves the contract.
- `plugin.config.ts` becomes web code, and the entry of the library. Its default export is what the app loads. `src/rsbuild/definition.ts` and its generated module go.
- `widgets` becomes an object keyed by the id of the widget, so tsc refuses an id twice.
- tsc checks the widgets. `pluginLibrary` checks in Node only what it reads: the id and the include paths.
- The example adds `pluginTypeCheck()` to its `rslib.config.ts`, so a type error fails `sclang-rpc-cli lib`.
- The page alone renders the widgets of `plugin.config.ts` in `App.tsx`, in this branch.

Measured on 2026-12-10 in a scratch plugin, with the packages of the example (Node 24.18, Rsbuild 2.3.5, Rslib 1.1.0, TypeScript 6.0.3):

- A bare `import("./src/Slider.tsx")` in `plugin.config.ts`: the `loadConfig` of Rsbuild returns, then Node exits with code 1 on the rejection `ERR_UNKNOWN_FILE_EXTENSION ".tsx"`. Without the extension, the rejection is `ERR_MODULE_NOT_FOUND`. Inside a function, the import never runs in Node.
- With `plugin.config.ts` as the entry of Rslib, each `import()` becomes a chunk by default: the library was three files. With `output.asyncChunks: false`, it is one `index.js`, and the widget renders with its CSS.
- In `tsconfig.node.json` (NodeNext, no `jsx`), tsc refuses the import of a component: TS6142 for `./src/Slider.tsx`, TS2835 for `./src/Slider`. In a project like `tsconfig.app.json`, both pass, and a module whose default export is not a component gives TS2322.
- With `widgets: Record<WidgetId, Widget>` and `WidgetId` a letter then any text, tsc refuses the ids `"42"` and `"1st"` (TS2353), and an id twice (TS1117).
- `pluginTypeCheck()` in an `rslib.config` fails the build on a type error.

## The contract after this branch

`packages/sclang-rpc-cli/src/plugin.ts`:

```ts
export const SDK_VERSION = 9;

/** The id of a widget, a key of `widgets`, which starts with a letter. */
export type WidgetId = `${Letter | Uppercase<Letter>}${string}`;

export interface Widget {
  slot: SlotId;
  title: string;
  /** The module of the component, such as `async () => await import("./src/Freq.tsx")`. The app renders its default export. */
  component: () => Promise<{ default: ComponentType }>;
}

/** The plugin.config.ts at the root of a plugin: the entry of its library, whose default export the app loads. */
export interface PluginConfig {
  id: string;
  includePaths?: string[];
  /** The widgets, by their ids, in the order of the slot. */
  widgets: Record<WidgetId, Widget>;
}

export function isPluginConfig(value: unknown): value is PluginConfig;
export function definePlugin(config: PluginConfig): PluginConfig;
```

- `WidgetConfig`, `PluginDefinition` and `isPluginDefinition` go. `SLOTS`, `SHARED_MODULES`, `SHARED_GLOBAL`, `PluginManifest` and `CatalogEntry` stay.
- `isPluginConfig` checks the id, each widget (slot, title, `component` a function) and, when present, `includePaths` as a list of strings. `isRecord` of `sclang-rpc` refuses a list, so a `widgets` of the old shape fails.
- The letter first: an object puts the keys that look like integers before the others, so an id like `42` would move its widget to the front of the slot.

## The CLI after this branch

- `src/plugin-config.ts`: `Plugin` becomes `{ id, includePaths }`. `checkPlugin` checks that the default export is an object, the id, and the include paths, with the checks and messages of now. `checkWidgets`, `componentOf` and their messages go.
- `src/rsbuild/library.ts`: the entry is the `plugin.config.ts` of the root. `pluginLibrary` merges `tools.rspack.output.asyncChunks: false` into the environment, next to its other settings, and takes `id` and `includePaths` from `loadPlugin`.
- `src/rsbuild/definition.ts` goes, and with it the write into `node_modules/.cache/sclang-rpc-cli`.
- `src/sclang.ts` does not change: it reads `includePaths` from `loadPlugin`.

## The app after this branch

- `src/plugins/load.ts`: `isPluginConfig` replaces `isPluginDefinition`. `LoadedPlugin` becomes `{ entry, config }`. The error says `exports no configuration of a plugin`.
- `src/plugins/PluginSlot.tsx`: it renders `Object.entries(plugin.config.widgets)`, filtered by slot. `WidgetView` takes the id and the widget: the id gives `data-plugin` and the key, and `lazy` calls `widget.component`. The cache of the lazy components by widget stays.
- `src-tauri/src/plugins.rs`: `SDK_VERSION` becomes 9. Its test compares it with `plugin.ts`.

## The example after this branch

```ts
import { definePlugin } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "example",
  includePaths: ["sclang"],
  widgets: {
    "example.freq": {
      slot: "panel",
      title: "Freq",
      component: async () => await import("./src/Freq.tsx"),
    },
    // example.pan, example.gate and example.scope, the same way
  },
});
```

- `tsconfig.app.json` includes `plugin.config.ts`, and `tsconfig.node.json` excludes it.
- `rslib.config.ts` adds `pluginTypeCheck()`. The type check covers `tsconfig.app.json`, so `plugin.config.ts` too.
- `App.tsx` imports `../plugin.config.ts`, and makes a `lazy` component of each widget at the load of its module. `<main>` renders them, in the order of the keys, inside one `Suspense`. Its imports of `Freq`, `Pan`, `Gate` and `Scope` go. The DOM of `<main>` stays the same: the components, without a wrapper.

Effects to check in step 2:

- Under `lib --watch`, a change of the widgets of `plugin.config.ts` builds the library again. A change of `id` or `includePaths` still needs a new start, because `pluginLibrary` reads them once.
- A type error in the example fails `lib`. So `yarn dev:tauri` stops at its first build, and a build under `--watch` fails while the app keeps the last library.
- In the page alone, a hot update of `plugin.config.ts` runs `App.tsx` again. Its new connection takes the bridge from the old one, as a change of `App.tsx` does now.

## Tests

Each changed test names its bug.

- `packages/sclang-rpc-cli/test/library.test.ts`: its `plugin.config.ts` takes the new shape. The first test reads the widget from `Object.values(config.widgets)`, calls `component()`, and checks that `index.js` is the only `.js` file of `dist/lib`. Its name gets "from one index.js". Bug: without `asyncChunks: false`, each component becomes a chunk. The next build then removes those chunks at its start, and keeps the old `index.js` that imports them, as the second test shows. The test fails before the change too, because `checkPlugin` refuses `widgets` as an object.
- `packages/sclang-rpc-cli/test/plugin-config.test.ts`: the cases of an unknown slot and of a widget twice go, because tsc refuses them now. The test keeps its other cases and its bugs, and its name drops the slot and the widget. Its plugin folder loses `src/Slider.tsx`. In `test/helpers.ts`, `pluginConfig` gives `widgets: {}`, and `slider` goes.
- `packages/sclang-rpc-cli/test/cli.test.ts`: the `plugin.config.ts` of the test of `sclang` takes the new shape. Its bug does not change.
- `src/plugins/PluginSlot.test.tsx`: the fixtures take an object of widgets and `component`. The bugs do not change.
- `App.tsx` gets no unit test. It connects at the load of its module, to `SCLANG_RPC_URL`, which the tests do not define. The flow "Plugin in the browser" of run-sc-app checks it.

## Docs

- `docs/plugins.md`:
  - The introduction: `plugin.config.ts` is the entry of the library.
  - The table of the packages, and the sentence that no code of `sclang-rpc-cli` runs in the page. `definePlugin` returns its argument, and the library and the page alone bundle it. The library bundles every import, a devDependency too.
  - "plugin.config.ts": the new sample. Then the widgets by id, the letter first and its reason. Then why a function and not a bare `import()`, and that the file runs in Node and in the library, so it imports no Node module. tsc checks the widgets, and `pluginLibrary` the id and the include paths. `App.tsx` imports the file.
  - "The generated module" becomes "The default export of the library": the contract above, and `asyncChunks: false`, which keeps the library one file.
  - "The library": the entry, and the effects of `lib --watch` above.
  - "Loading": `PluginConfig`, and `widget.component()` in the diagram.
  - "Write a plugin": the tsconfigs, `pluginTypeCheck()` in `rslib.config.ts`, and `App.tsx`, which renders the widgets of `plugin.config.ts`.
- `packages/sclang-rpc-cli/README.md`: the list of the files, without `definition.ts`, and the section `pluginLibrary`.
- `CLAUDE.md`: the item "Configuration of a plugin".
- `docs/development.md`: the effect of a change of `plugin.config.ts` under `yarn tauri dev`, and the line on the tsconfigs of the example.
- `plans/roadmap.md`: decision 11, a section for this branch before phase 4, and `SDK_VERSION` 10 for phase 4.
- `.claude/skills/run-sc-app/SKILL.md`: no change expected. I read its lines on the page alone after step 2.

## Workflow

- Branch `refactor/plugin-config-entry` from `main`, in a worktree: `git worktree add <scratchpad>/plugin-config-entry -b refactor/plugin-config-entry main`. First, `ListAgents`, `git worktree list` and `lsof -a -d cwd -c claude -Fpn` show the other sessions in the checkout, and I do not switch its branch. The worktree needs `yarn install --immutable`, `yarn --cwd plugins/example install --immutable` and `yarn build:packages`. The clippy of the hook runs with `CARGO_TARGET_DIR=/Users/nick/Projects/sc-app4/src-tauri/target`.
- I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit, which the hook checks with `yarn check`. Then I report in a few lines and go on. If a check fails in a way that the plan does not foresee, I stop and ask.
- In step 1, the tests come first, and fail.
- Before each build, test run or cargo run, I read `ps` and `memory_pressure -Q`. I time the run with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- Before a flow with real ports, I read which processes listen on 1420, 3001, 57131 and UDP 57120. If a process that I did not start holds one, I stop and ask.
- I commit before the end of each sitting, because the scratchpad can be emptied overnight.
- Before the PR, the agent `nick-rules:reviewer` reviews the branch, and I fix what it finds. Then I push and open the PR, and I stop: you merge it.

## Step 0: the plans

- This plan, as `plans/plugin-config-entry.md`.
- `plans/roadmap.md`, as above.

## Step 1: the contract, the CLI, the app and the config of the example

One commit, because the hook type-checks the example against the contract.

- The tests above come first, and fail.
- The contract, the CLI, the app and `plugins.rs`, as above.
- The example: `plugin.config.ts` and the two tsconfigs.

Checks:

- `yarn test` at the root, `cargo test` in `src-tauri`, and `yarn --cwd plugins/example check`.
- `yarn --cwd plugins/example lib`: `dist/lib` holds `index.js`, `manifest.json` and `sclang`, and nothing else.
- In the example, one at a time, then reverted: a widget id twice gives TS1117, the id `42` gives TS2353, and a missing component gives a tsc error and fails `lib`.

## Step 2: the page alone, and the type check of the library

- `App.tsx` and `rslib.config.ts`, as above.

Checks:

- `yarn build` at the root.
- A type error in `plugin.config.ts` fails `lib`. Under `lib --watch`, it fails the build, and `dist/lib` keeps its `index.js`.
- The effects above, under `yarn dev:plugin` and `yarn dev:tauri`.
- The flows of run-sc-app with the real sclang: the smoke test with the plugins folder, "Plugin in the browser", and "Plugins in the page of the app". The page alone shows Freq, Pan, Gate and the scope, from the config. The app shows the same widgets, with `data-plugin` set to their ids.

## Step 3: the docs

- The docs above. Then `yarn check`.

## Step 4: review and PR

- `nick-rules:reviewer` reviews the branch, code and comments. The fixes take one commit.
- I push, open the PR, and stop for your merge.

## Verification, in short

- Unit tests: `yarn test` at the root, which also runs the unit tests of the example.
- Builds: `yarn build` at the root: the checks, the packages, `sclang-rpc-cli build` and `lib` of the example, both with the type check, and the app.
- Rust: `cargo test` in `src-tauri`, for `SDK_VERSION`.
- Behavior: `dist/lib` is one `index.js`; tsc refuses an id twice; a type error fails `lib`; the flows of run-sc-app show the widgets of the config in the page alone and in the app.

## After step 3: App.tsx as before

On 2026-12-10, after step 3, the user asked to keep the `App.tsx` of the example as it was on `main`. It imports `Freq`, `Pan`, `Gate` and `Scope` from `src/`, and does not read `plugin.config.ts`. So the page alone no longer bundles `definePlugin`, and a change of `plugin.config.ts` no longer runs `App.tsx` again. `pluginTypeCheck()` stays in `rslib.config.ts`.

## Done

Measured on 2026-12-10, on this branch:

- `yarn test` passes 99 tests at the root, 24 of them of `sclang-rpc-cli`, then the 11 of the example. `cargo test` passes its 23 tests. `yarn build` passes, with the type check in `sclang-rpc-cli build` and `lib` of the example.
- The `dist/lib` of the example is one `index.js` of 43 KB, next to `manifest.json` and `sclang/`. Without `asyncChunks: false`, the library test fails on a chunk `8.js`.
- In the example, tsc refuses an id twice (TS1117), the id `42` (TS2353) and a missing component (TS2307). `lib` fails on the missing component, and on a type error, also under `--watch`, where `dist/lib` keeps its `index.js`. `yarn dev:tauri` stops at its first build.
- The smoke test passes its 27 checks with the plugins folder. The flows "Plugin in the browser" and "Plugins in the page of the app" pass with the real sclang.

The review found no bug in the code, and two gaps in the docs, which one commit fixes:

- tsc checks the widgets only in a plugin that type-checks its configuration, as the example does. Without it, a widget that is not valid builds, and the app refuses the whole library.
- A function as the default export passes `sclang-rpc-cli lib`, because the `loadConfig` of Rsbuild calls it, but the app refuses the library. Measured on this branch.
