# Plan: plugin components in the tree of the app

## Context

On 2026-12-06 the user asked for four changes to the plugins of sc-app:

1. A plugin does not evaluate sclang code with `evaluateOnReady`. The developer of the plugin evaluates it in an editor.
2. The developer writes the `SclangRpcProvider` in the `App.tsx` of the plugin. `App.tsx` calls `createSclangService` and gives the service to the provider, which takes no `main` and no `bridge`. The URL of the bridge comes from `source.define` in `rsbuild.config.ts`.
3. `sclang-rpc-plugin` has no `ParcelBoundary`. The page of the app wraps each plugin in an error boundary.
4. `createParcel` does not wrap the component in a `SclangRpcProvider`. One provider sits at the root of the page of the app, with no nested providers.

Items 3 and 4 do not work with parcels. `createParcel` calls `createRoot`, so each parcel is a separate React tree, and context and error boundaries act only inside one tree. Also, `SHARED` does not hold `sclang-rpc/react`: the `mf-manifest.json` of the example lists only `react`, `react-dom`, `react-dom/client` and `sclang-rpc`. So each plugin bundles a context of its own.

The user accepted these decisions:

- A contribution is a React component, which the app renders in its own tree. `createParcel`, `Parcel`, `ParcelProps` and `identifierPrefix` go.
- `sclang-rpc/react` joins `SHARED`, so the provider of the app and `useSclang` of a plugin use one context.
- One `SclangService` at the root serves every plugin. The service per plugin and its `dispose` go. The page never calls `dispose` now, so the behavior stays the same.
- `activate`, `HostApi`, `evaluateOnReady`, the `.scd` loader, the alias `sclang-rpc-plugin/definition` and `useSclangStatus` lose their users, so they go. `SDK_VERSION` becomes 3, for every change of this branch.
- The `rsbuild.config.ts` of a plugin derives `SCLANG_RPC_URL` from `dev` in `plugin.config.ts`, with `readSettings` of `sclang-rpc-bridge/settings`. The CLI bridge reads the same `dev`, so the port has one owner.
- `main.scd` stays in the example, as a file that the developer evaluates. `npm run sclang` stays.

## Workflow

- Branch `feat/plugin-components`, from `feat/state-sharing`. It exists already.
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
- `src/rsbuild.ts`: `readPlugin` stops resolving `main`. The generated module holds only `id` and `contributions`. `remote()` loses the `.scd` rule and the alias, and `DEFINITION` goes.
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
      source: { define: { SCLANG_RPC_URL: JSON.stringify(`ws://127.0.0.1:${wsPort}`) } },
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
    return <SclangRpcProvider service={service}>{/* the slider and the status line, as now */}</SclangRpcProvider>;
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

## Step 3: the contributions render in the tree of the app

sclang-rpc-plugin:
- `src/index.ts`: `Contribution.load()` returns `Promise<{ default: ComponentType }>`. `Parcel`, `ParcelProps` and `HostApi` go.
- `src/react.tsx` and the export `./react` go.
- `src/rsbuild.ts`: `SHARED` adds `"sclang-rpc/react": { requiredVersion: "^0.1.0" }`, with one line of comment: it holds the context of `SclangRpcProvider`, so the app and its plugins need one copy. The generated `load` becomes `() => import(<component>)`.
- `package.json`: the description drops the parcels. The dependency `sclang-rpc`, the peer `react-dom`, and the devDependencies `react`, `react-dom`, `@types/react-dom` and `@rsbuild/plugin-react` go. `react` stays a peer, for the type `ComponentType`.
- `rslib.config.ts` loses `pluginReact`, and `tsconfig.json` loses `jsx`.
- `npm install` at the root updates both lockfiles. It only removes packages.

App:
- `src/connection.ts`: `export const pluginService = createSclangService(connection)`.
- `src/main.tsx`: `<SclangRpcProvider service={pluginService}>` around `<App />`, inside StrictMode.
- `src/plugins/ParcelHost.tsx` becomes `src/plugins/PluginSlot.tsx`, with `git mv`:
  - `ContributionBoundary`: a class with `getDerivedStateFromError`. It shows `<div role="alert" className="plugin-failure">{title} is not available: {message}</div>`, for an error of the load or of the render.
  - `ContributionView`: `useState(() => lazy(() => contribution.load()))`, then the boundary around `<div data-plugin={id}>` around `Suspense`. The boundary stays outside `data-plugin`, so the driver does not count an error as a drawn component.
  - `PluginSlot`: one `ContributionView` for each contribution to the slot.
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
