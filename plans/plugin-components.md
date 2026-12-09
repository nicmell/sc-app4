# Plan: plugin components in the tree of the app

## Context

On 2026-12-06 the user asked for four changes to the plugins of sc-app:

1. A plugin does not evaluate sclang code with `evaluateOnReady`. The developer of the plugin evaluates it in an editor.
2. The developer writes the `SclangRpcProvider` in the `App.tsx` of the plugin. `App.tsx` calls `createSclangService` and gives the service to the provider, which takes no `main` and no `bridge`. The URL of the bridge comes from `source.define` in `rsbuild.config.ts`.
3. `sclang-rpc-plugin` has no `ParcelBoundary`. The page of the app wraps each plugin in an error boundary.
4. `createParcel` does not wrap the component in a `SclangRpcProvider`. One provider sits at the root of the page of the app, with no nested providers.

Items 3 and 4 do not work with parcels. `createParcel` calls `createRoot`, so each parcel is a separate React tree, and context and error boundaries act only inside one tree. Also, `SHARED` does not hold `sclang-rpc/react`: the `mf-manifest.json` of the example lists only `react`, `react-dom`, `react-dom/client` and `sclang-rpc`. So each plugin bundles a context of its own.

The user accepted these decisions:

- A widget is a React component, which the app renders in its own tree. `createParcel`, `Parcel`, `ParcelProps` and `identifierPrefix` go.
- `sclang-rpc/react` joins `SHARED`, so the provider of the app and `useSclang` of a plugin use one context.
- One `SclangService` at the root serves every plugin. The service per plugin and its `dispose` go. The page never calls `dispose` now, so the behavior stays the same.
- `activate`, `HostApi`, `evaluateOnReady`, the `.scd` loader, the alias `sclang-rpc-plugin/definition` and `useSclangStatus` lose their users, so they go. `SDK_VERSION` becomes 3, for every change of this branch.
- The `rsbuild.config.ts` of a plugin derives `SCLANG_RPC_URL` from `dev` in `plugin.config.ts`, with `readSettings` of `sclang-rpc-bridge/settings`. The CLI bridge reads the same `dev`, so the port has one owner.
- `main.scd` stays in the example, as a file that the developer evaluates. `npm run sclang` stays.

## Workflow

- Branch `feat/plugin-components`, from `feat/state-sharing`. It exists already. After step 3 it moved onto `main`, which holds `feat/state-sharing` since PR #21.
- I implement every step myself, on Opus 5.5 at max effort.
- Each step ends with its checks and one commit. Then I report in a few lines and go on. If a check fails or a decision comes up, I stop and ask.
- Before each `npm run build`, I read `ps` and `memory_pressure -Q`. I time the build with `/usr/bin/time -l`, and add the numbers to the memory `build-timings.md`.
- `npm run test:sclang` and `cargo test` do not run: no file of the quark, of `protocol.ts` or of `src-tauri` changes.
- At the end, I ask before I push the branch and open the PR.

## Step 0: start the branch

- The reformatting of `packages/sclang-rpc/src/service.ts` and `plugins/example/plugin.config.ts` left the working tree before this step, so the branch starts from the committed files.
- One commit: this plan, as `plans/plugin-components.md`.

## Step 1: no sclang code in the plugins

sclang-rpc:

- `src/service.ts` and `src/index.ts`: delete `evaluateOnReady`, and its test in `test/unit/service.test.ts`.
- `src/react/index.tsx`: `SclangRpcProvider` loses `main`.

sclang-rpc-plugin:

- `src/index.ts`: `PluginConfig.main`, `PluginDefinition.main` and `PluginDefinition.activate` go. `SDK_VERSION` becomes 3.
- `src/rsbuild.ts`: `readPlugin` stops resolving `main`. The generated module holds only `id` and `widgets`. `remote()` loses the `.scd` rule and the alias, and `DEFINITION` goes.
- `client.d.ts`: the module `*.scd` and `sclang-rpc-plugin/definition` go.
- `test/rsbuild.test.ts`: the first test asserts that the module imports each component and holds no `main`. The test "with main false" goes, and so does the case `boot.scd`.

App:

- `src/plugins/load.ts`: `activatePlugins` stops calling `activate`. It still gives each plugin a `HostApi`, which the parcels use until step 3.

Example:

- `plugin.config.ts`: `main` goes.
- `src/index.tsx`: no import of the definition, and no `main`.
- `main.scd`: its header says that the developer evaluates it in an editor, and that it frees the run before, so it can run again.

Docs:

- `docs/plugins.md`: `main` in `plugin.config.ts`, `activate` in the generated module and in the loading diagram, the page alone, and `main.scd` in "Write a plugin". "nil before the boot of the server" becomes "nil before main.scd runs".
- `docs/app.md`: `activate(host)` leaves the start diagram.
- `docs/development.md`: a new step after the start of sclang: evaluate `plugins/example/main.scd` in it, from the editor.
- `packages/sclang-rpc/README.md`: the provider without `main`, and no `evaluateOnReady`.
- `.claude/skills/run-sc-app/SKILL.md`: the flow "Plugin in the browser" writes `main.scd` into the pipe of sclang after the server options, and again after `~freq = 220`. The bullets, the human path and the test count of `sclang-rpc` (32 to 31) follow.

Checks:

- `npm test` and `npm run build` pass.
- The flow "Plugin in the browser" shows 440 Hz, then 220 Hz after `~freq.set(220)`. After `~freq = 220`, it shows the note "~freq is not a control bus". After `main.scd` again it shows 440 Hz, and 632 Hz after the drag.

## Step 2: the page alone makes its own connection

sclang-rpc:

- `src/react/index.tsx`: `SclangRpcProvider` takes only `service`, which the context holds. `fromBridge`, `sclangOf` and `useSclangStatus` go. The import of `sclang-rpc` becomes `import type`, so the comment about a relative import goes.

sclang-rpc-plugin:

- `src/rsbuild.ts`: `remote()` stops writing `window.__SCLANG_RPC__` in the page. `readPlugin` stops checking `dev`, because `readSettings` checks it in the CLI and in `rsbuild.config.ts`. `Plugin.settings` goes, and so does the test case `dev.wsPort`: `packages/sclang-rpc-bridge/test/settings.test.ts` covers it.
- `client.d.ts` and the export `./client` go, because only the reference to the types of Rsbuild remains.

Example:

- `rsbuild.config.ts`:

  ```ts
  export default defineConfig(async () => {
    const { wsPort } = await readSettings(process.cwd());
    return {
      plugins: [pluginReact(), pluginSclangRpc()],
      source: {
        define: { SCLANG_RPC_URL: JSON.stringify(`ws://127.0.0.1:${wsPort}`) },
      },
      // html, server and tools as now
    };
  });
  ```

  Rsbuild 2.3.5 awaits a configuration function. At each restart, it loads `rsbuild.config.ts` and `plugin.config.ts` fresh.

- `src/env.d.ts`: the reference to `@rsbuild/core/types`, and `declare const SCLANG_RPC_URL: string`.
- `src/App.tsx`:

  ```tsx
  const connection = connectSclang({ url: SCLANG_RPC_URL });
  const service = createSclangService(connection);

  export default function App() {
    const [status, setStatus] = useState<Status>();
    useEffect(() => connection.onStatus(setStatus), []);
    return (
      <SclangRpcProvider service={service}>
        {/* the slider and the status line, as now */}
      </SclangRpcProvider>
    );
  }
  ```

- `src/index.tsx`: it renders `<App />` alone.

Docs:

- `docs/plugins.md`: the page alone, the table of the packages, and the bullet about `index.html` in "Module Federation". In "Write a plugin": `rsbuild.config.ts`, `index.tsx`, `App.tsx` and `env.d.ts`.
- `packages/sclang-rpc/README.md`: "Connect a page" with `connectSclang`, `createSclangService` and the provider with `service`.
- `packages/sclang-rpc-bridge/README.md`: the `rsbuild.config.ts` of a plugin also imports `readSettings`.
- `CLAUDE.md`: "Configuration of a plugin" adds that `rsbuild.config.ts` reads `dev` for the URL of the page alone.
- `.claude/skills/run-sc-app/SKILL.md`: the page alone takes its port from `plugin.config.ts`, so `SC_APP_WS_PORT` applies only to the page of the app.

Checks:

- `npm test` and `npm run build` pass.
- The flow "Plugin in the browser" again, with the same results.
- While the dev server runs, set `dev.wsPort` to 57132 and reload the page. The status shows sclang, so the bridge and the page moved together. Then restore the value.

## Step 3: the widgets render in the tree of the app

sclang-rpc-plugin:

- `src/index.ts`: `Widget.load()` returns `Promise<{ default: ComponentType }>`. `Parcel`, `ParcelProps` and `HostApi` go.
- `src/react.tsx` and the export `./react` go.
- `src/rsbuild.ts`: `SHARED` adds `"sclang-rpc/react": { requiredVersion: "^0.1.0" }`, with one line of comment: it holds the context of `SclangRpcProvider`, so the app and its plugins need one copy. The generated `load` becomes `() => import(<component>)`.
- `package.json`: the description drops the parcels. The dependency `sclang-rpc`, the peer `react-dom`, and the devDependencies `react`, `react-dom`, `@types/react-dom` and `@rsbuild/plugin-react` go. `react` stays a peer, for the type `ComponentType`.
- `rslib.config.ts` loses `pluginReact`, and `tsconfig.json` loses `jsx`.
- `npm install` at the root updates both lockfiles. It only removes packages.

App:

- `src/connection.ts`: `export const pluginService = createSclangService(connection)`.
- `src/main.tsx`: `<SclangRpcProvider service={pluginService}>` around `<App />`, inside StrictMode.
- `src/plugins/ParcelHost.tsx` becomes `src/plugins/PluginSlot.tsx`, with `git mv`:
  - `WidgetBoundary`: a class with `getDerivedStateFromError`. It shows `<div role="alert" className="plugin-failure">{title} is not available: {message}</div>`, for an error of the load or of the render.
  - `WidgetView`: `useState(() => lazy(() => widget.load()))`, then the boundary around `<div data-plugin={id}>` around `Suspense`. The boundary stays outside `data-plugin`, so the driver does not count an error as a drawn component.
  - `PluginSlot`: one `WidgetView` for each widget to the slot.
- `src/plugins/load.ts`: `activatePlugins` and `ActivePlugin` go.
- `src/plugins/index.tsx`: no activation and no `connection`. A plugin that does not load goes to the output with `appendOutput`.

Driver and docs:

- `.claude/skills/run-sc-app/driver.mjs`: the two checks of `SC_APP_PLUGINS` say "components" instead of "parcels".
- `docs/plugins.md`: the introduction, the note about the document on parcels, and the table of the packages. Also the generated module, the loading diagram and the life cycle. Also the isolation, sclang from a plugin, and the shared modules. The life cycle becomes text: React mounts the component with the slot, and StrictMode applies to it. The isolation gets errors, ids from one tree, and no element of its own.
- `docs/app.md`: the start diagram renders the components. "The page" names the provider in `main.tsx` and the boundary in `plugins/`.
- `docs/architecture.md`: the table and the diagram drop the parcel and the service per plugin.
- `docs/README.md`: "the parcels of its plugins" becomes "the components of its plugins".
- `CLAUDE.md`: the line "Plugins" drops `createParcel`.
- `.claude/skills/run-sc-app/SKILL.md`: the checks of `SC_APP_PLUGINS`, and the test counts.

Checks:

- `npm test` and `npm run build` pass.
- `plugins/example/dist/mf-manifest.json` lists `sclang-rpc/react` in `shared`.
- With the dev server of the example on 3001, run `SC_APP_PLUGINS='[{"id":"example","manifest":"http://localhost:3001/mf-manifest.json"}]' SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.mjs smoke`. Every check passes, the two checks of the plugins included, with no console error. `calls` shows the `subscribe` of the slider, through the service of the root.

## Step 4: end to end

- The flow "Plugin in the browser" again, on the final code.
- The page of the app in Chrome with the real sclang: `npm --prefix plugins/example run dev` gives the bridge on 57131 and the plugin on 3001. The driver opens the page of the app on 1430, with `--real` and `SC_APP_PLUGINS`. After `main.scd` on the pipe of sclang, the slider in the panel shows 440 Hz, and 220 Hz after `~freq.set(220)`.
- The real app, with `app.sh start` and `app.sh shot`: the panel shows the slider with the note "~freq is not a control bus", because nobody evaluated `main.scd`. The status bar shows sclang. Then `app.sh stop`. This opens a window on your desktop, so I ask right before. No clicks or keys.
- Ports 1430, 3001, 57131 and 57120 must be free. A running `npm run tauri dev` holds the last three.

Then I ask before I push the branch and open the PR.

## Iteration 2: the config as the argument of pluginSclangRpc, and the main.scd of the plugins at the start of the app

### Context

Iteration 1 is on `feat/plugin-components`, in four commits. They hold the plan (`7d36d73`), no `main` (`a5ea704`), and the explicit provider in the page alone (`808ad52`). The fourth renders the components in the tree of the app (`e9045c1`).

On 2026-12-06 the user asked for three more changes:

1. The default export of `plugin.config.ts` becomes the argument of `pluginSclangRpc`, and `pluginSclangRpc` adds the defines.
2. `main.scd` stays in the configuration. Alone in development, the plugin does not evaluate it: the developer does. The file still goes into the build and into the watch of the dev server.
3. When the Tauri app starts, it evaluates the `main.scd` of every plugin.

### Decisions

My reading of the request. At the review of this plan, you accept or correct each one.

- `plugin.config.ts` stays a file: the CLI reads `dev` in it. `rsbuild.config.ts` imports it and passes its default export to `pluginSclangRpc`.
- `pluginSclangRpc(config, { root })` becomes synchronous. It checks the configuration as now, and names `plugin.config.ts` in its errors. The check of `dev` comes back.
- The define is `SCLANG_RPC_URL`, the URL of the bridge at `dev.wsPort`. `sclang-rpc-plugin/client` declares it again, because the package that defines it owns it. `rsbuild.config.ts` loses `readSettings` and `source.define`.
- `main?: string` in `PluginConfig`: the path of the sclang file, relative to the root. The configuration names it: no default to `main.scd`, and no `false`.
- The generated module imports `main` as an asset module, with `type: "asset/source"`. Its text goes to `PluginDefinition.main`. The dev server watches the file as part of the module graph. If you want a separate file next to the manifest instead, for example for the Rust side, say so.
- The page of the app evaluates the mains, not the Tauri process. In development the catalog points to the dev server over HTTP, and the Rust side has no HTTP client. A new crate needs a new lockfile, and `CLAUDE.md` says that the regeneration fails until 2026-12-09.
- "When the app starts" means once per load of the page, at the first answer of sclang, in the order of the catalog. A reconnection of the bridge does not evaluate them again. A reload of the page does.
- An error of a main goes to the output panel, and the next main runs anyway.
- `SDK_VERSION` stays 3: no release had version 3.

### Workflow

- Same branch. I implement each step myself, on Opus 5.5 at max effort. Each step ends with its checks and one commit, and I report in a few lines.
- Before each `npm run build`, I read `ps` and `memory_pressure -Q`, and I time the build with `/usr/bin/time -l`. The numbers go to the memory `build-timings.md`.
- The first commit adds this plan to `plans/plugin-components.md`, as "Iteration 2".
- `npm run test:sclang` and `cargo test` do not run: no file of the quark, of `protocol.ts` or of `src-tauri` changes.

### Step 4: `pluginSclangRpc` takes the configuration, and adds the define

sclang-rpc-plugin:

- `src/rsbuild.ts`:
  - `pluginSclangRpc(config: PluginConfig, { root = process.cwd() } = {}): RsbuildPlugins`. `readPlugin` becomes `checkPlugin(config, root)`, without `loadConfig`.
  - `resolveSettings(config.dev)` comes back, with its error `dev.wsPort must be a port number` after the path of `plugin.config.ts`.
  - `remote()` merges a `source.define` of `SCLANG_RPC_URL`: the JSON text of `ws://127.0.0.1:<wsPort>`. It keeps the restart on a change of `path.join(root, PLUGIN_CONFIG)`.
- `client.d.ts` comes back, with the export `./client`: the reference to the types of Rsbuild, and `declare const SCLANG_RPC_URL: string`.
- `test/rsbuild.test.ts`: the tests pass the configuration as the argument, and `assert.throws` replaces `assert.rejects`. A new test asserts the define of a `dev.wsPort`. The case `dev.wsPort` comes back in "names its problems".

Example:

- `rsbuild.config.ts`: a plain object again, with `import plugin from "./plugin.config.ts"` and `pluginSclangRpc(plugin)`.
- `src/env.d.ts`: one line again, `/// <reference types="sclang-rpc-plugin/client" />`.

Docs:

- `docs/plugins.md`: the table of the packages, the page alone, the bullets of `pluginSclangRpc` in "Module Federation", and "Write a plugin" for `rsbuild.config.ts` and `env.d.ts`.
- `packages/sclang-rpc-bridge/README.md`: `rsbuild.config.ts` passes `plugin.config.ts` to `pluginSclangRpc`, instead of the call of `readSettings`.
- `CLAUDE.md`: "Configuration of a plugin".

Checks:

- `npm test` and `npm run build` pass.
- The flow "Plugin in the browser" of run-sc-app passes.
- While the dev server runs, set `dev.wsPort` to 57132. The page reloads on the new port, so the restart reads `plugin.config.ts` again through the import. Then restore the value.

### Step 5: `main` in the configuration, in the build, and at the start of the app

sclang-rpc-plugin:

- `src/index.ts`: `PluginConfig.main?: string` and `PluginDefinition.main?: string`, the text of the file.
- `src/rsbuild.ts`: `checkPlugin` resolves `main` against the root, with the error `main, boot.scd, does not exist`. The generated module imports it and holds `main`. `remote()` adds the rule `{ test: /\.scd$/, type: "asset/source" }` again.
- `test/rsbuild.test.ts`: the module imports `main` and holds it. Without `main`, it holds no sclang code. The case `boot.scd` comes back.

App:

- New `src/plugins/mains.ts`, with only type imports: `evaluateMains(plugins, connection, onError)`. It waits for the first client that answers, through `connection.onClient`. Then it evaluates each `definition.main` with `client.request("eval", { code })`, in the order of the catalog.
- New `src/plugins/mains.test.mjs`, with a fake connection and a fake client:
  - The mains run once, in order, at the first client, and not at the next client.
  - A main that fails goes to `onError`, and the next one runs.
  - A plugin without `main` does not run anything.
- `src/plugins/index.tsx`: after `loadPlugins`, it calls `evaluateMains` with the connection of the page. An error goes to the output as `ERROR: <id>: <message>`.

Example:

- `plugin.config.ts`: `main: "main.scd"` again.
- `main.scd`: its header says that the app evaluates it at its start. Alone in a browser, the developer evaluates it in an editor.

Docs:

- `docs/plugins.md`: `main` in `plugin.config.ts`, `main` in the generated module, a line of the loading diagram, and `main.scd` in "Write a plugin". The `.scd` file enters the bundle as text again.
- `docs/app.md`: the start diagram evaluates the main of each plugin once sclang answers. "The page" says so for `plugins/`.
- `.claude/skills/run-sc-app/SKILL.md`: a new flow "Plugins in the page of the app, with the real sclang". The page of the app evaluates `main.scd` at the first answer of sclang, and the slider follows `~freq`.

Checks:

- `npm test` passes, with the 3 new tests of the app. `npm run build` passes.
- `node_modules/.cache/sclang-rpc-plugin/plugin.js` of the example imports `main.scd`.
- The flow "Plugin in the browser", with one more read before the pipe evaluates `main.scd`: the slider says "~freq is not a control bus", because the page alone does not evaluate it.
- The smoke test with `SC_APP_PLUGINS` passes as in iteration 1. `calls` shows one `eval` of the code of `main.scd` before the first evaluation of the editor.

### Step 6: end to end

- The new flow of the skill: the page of the app with the real sclang and the example in its catalog. With no evaluation by hand, the slider shows 440 Hz. After `~freq.set(220)` from the editor, it shows 220 Hz.
- The real app, with `app.sh start` and `app.sh shot`: the slider shows 440 Hz, because the app evaluated `main.scd`. Then `app.sh stop`. It opens a window on your desktop and plays the sine of `main.scd` on your speakers, so I ask right before.
- Ports 1430, 3001, 57131 and 57120 must be free. A running `npm run tauri dev` holds the last three.

Then I ask before I push the branch and open the PR.
