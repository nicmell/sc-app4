# Plugins

A plugin is a frontend that the app loads with Module Federation, from its manifest. The `plugin.config.ts` at the root of the plugin describes it. The build reads that file in Node, and generates the module `./plugin`, which Module Federation exposes. Each contribution of the plugin is a parcel, which the app mounts in a slot of its window. A plugin is also a normal Rsbuild project: its `index.html` shows it alone in a browser, for development.

The design follows two documents:

- "Module Federation: come funziona e come costruire un'app a plugin "parcel" in React". It gives the contract of parcels, with the life cycle of single-spa, and the catalog that the app reads at runtime.
- "sc-app: analisi del nuovo ordine delle dipendenze dei plugin". It gives the packages, the isolation of the plugins and the static configuration.

## The packages

| Package | For a plugin | What it holds |
| --- | --- | --- |
| `sclang-rpc` | dependency | The client of the RPC, the connection of a page with `connectSclang`, the share of one user with `createSclangService`, and `evaluateOnReady`. `sclang-rpc/react` holds `SclangRpcProvider`, `useSclang`, `useSclangReady` and `useSclangStatus`. |
| `sclang-rpc-plugin` | devDependency | `definePlugin` and the contract. `sclang-rpc-plugin/react` holds `createParcel`. `sclang-rpc-plugin/rsbuild` holds the Rsbuild plugins of the app and of a plugin. `sclang-rpc-plugin/client` holds the types of a plugin. |
| `sclang-rpc-bridge` | devDependency | The CLI: the Node bridge next to the dev server of the plugin, and sclang. Its README holds the commands. |

A bundler copies the code of `sclang-rpc-plugin` into the plugin, so it needs to be only a devDependency.

## plugin.config.ts

```ts
import { definePlugin } from "sclang-rpc-plugin";

export default definePlugin({
  id: "example",
  name: "sc_app_example",
  main: "main.scd",
  contributions: [{ id: "example.slider", slot: "panel", title: "Example", component: "./src/Slider.tsx" }],
  dev: { sclang: "127.0.0.1:57120", wsPort: 57131 },
});
```

- `id` names the plugin, and `name` is its Module Federation name.
- `main` is the path of the sclang code of the plugin. If `main` is missing and `main.scd` exists, the plugin takes `main.scd`. With `false`, it has no sclang code.
- Each contribution names a slot, a title, and the path of a module whose default export is a React component. The slot `panel` is the right half of the window.
- `dev` holds the bridge of the plugin in development: the UDP address of sclang and the port of the WebSocket. A missing value takes its default, `127.0.0.1:57120` and `57131`.
- `definePlugin` returns the configuration as it is, with its types, like `defineConfig` of Rsbuild.
- The file runs in Node, so it must not import the components or their CSS. The paths are relative to the root of the plugin.
- The build checks the file, and names its problems with its path: a contribution that appears twice, an unknown slot, a component or a `main` that does not exist, a setting that is not valid.

## The generated module

From `plugin.config.ts`, `pluginSclangRpc` writes the module `./plugin` to `node_modules/.cache/sclang-rpc-plugin/plugin.js`. The module holds the `PluginDefinition` that the app loads:

```ts
interface PluginDefinition {
  id: string;
  contributions: Contribution[];
  main?: string; // the text of main.scd
  activate?(host: HostApi): void | Promise<void>;
}

interface Contribution {
  id: string;
  slot: "panel";
  title: string;
  load(): Promise<Parcel>;
}

interface Parcel {
  bootstrap?(): Promise<void>;
  mount(props: ParcelProps): Promise<void>;
  update?(props: ParcelProps): Promise<void>;
  unmount(props: ParcelProps): Promise<void>;
}

interface ParcelProps {
  domElement: HTMLElement;
  identifierPrefix: string;
  host: HostApi;
  props: Record<string, unknown>;
}

interface HostApi {
  apiVersion: 1;
  sclang: SclangService;
  notify(message: string, kind?: "info" | "error"): void;
}
```

- `load` imports `createParcel` and the component of the contribution. When a slot shows the contribution, the app downloads them.
- `createParcel(Component)` draws the component in a React root of its own, under an error boundary and a `SclangRpcProvider` with `host.sclang`. An error boundary of the app does not see another root.
- `activate` runs once per page, before the first mount. It evaluates `main` each time sclang answers, with `evaluateOnReady`, and reports an error with `host.notify`.
- `ParcelProps` gives the parcel its element, the prefix of the ids of its React root, the `HostApi` and the data of the slot.
- The page of the plugin alone imports the same module as `sclang-rpc-plugin/definition`.

## Loading

```mermaid
sequenceDiagram
  participant Page as Page of the app
  participant Files as Files of the plugin
  participant MF as Module Federation runtime
  participant Plugin as PluginDefinition
  Page->>Files: mf-manifest.json
  Page->>Page: check metaData.sclangRpc.sdkVersion
  Page->>MF: registerRemotes with the name of the manifest
  Page->>MF: loadRemote of name/plugin
  MF->>Files: the remote entry
  MF->>MF: share react, react-dom, react-dom/client and sclang-rpc
  MF-->>Page: the module ./plugin
  Page->>Plugin: activate(host), with a SclangService of its own
  Page->>Plugin: contribution.load()
  Plugin-->>Page: the parcel
  Page->>Plugin: bootstrap(), then mount() in a new element of the slot, with a prefix of ids of its own
```

A plugin built for another version of the contract stops before its code runs. A plugin that does not load appears in the output panel and in the slot, and the other plugins load anyway.

The life cycle of a parcel, as `ParcelHost` in `src/plugins/ParcelHost.tsx` drives it:

```mermaid
stateDiagram-v2
  [*] --> loaded: load()
  loaded --> bootstrapped: bootstrap()
  bootstrapped --> mounted: mount()
  mounted --> mounted: update(), when the data of the slot changes
  mounted --> [*]: unmount(), when the slot goes away
```

## Isolation in the page of the app

A parcel draws in the page of the app, without a Shadow DOM or an iframe. `createParcel` and `sclang-rpc-plugin` do the mechanical part of the isolation. The rest are rules for the author of a plugin, which nothing checks:

- Element: `createParcel` mounts the React root on `domElement`. Rule: the components use refs, and never look for elements in `document`. In the app, `#root` is the root of the app.
- Ids: `ParcelHost` gives each root its own prefix, such as `example.slider-1-`, and `createParcel` passes it to `createRoot`. Rule: the components take their ids from `useId`, never as literal text.
- Classes: the Rsbuild plugins put the Module Federation name in the classes of the CSS Modules, such as `sc_app_example__slider-wFznOB`. css-loader hashes only the path of the file and the name of the class. Without the name, two plugins built apart give `.root` of `src/App.module.css` the same class.
- Global CSS: rule: only `src/index.tsx`, the entry of the page alone, imports it. The app never loads that module. The CSS of the components goes in CSS Modules.

Three things stay shared, on purpose:

- The theme: `color`, `font-family` and the CSS variables of the app reach the parcels by inheritance.
- Portals: a dialog in `document.body` stays in the page of the app, and keeps the CSS of its plugin.
- Tests: the driver of run-sc-app finds the elements of a parcel with `document.querySelector`.

## sclang from a plugin

A plugin in the app reaches sclang only through `host.sclang`, the connection of the page, because of two properties of the bridge:

- The bridge keeps one client at a time, and closes the old one with 4002. A plugin with a WebSocket of its own closes the connection of the editor.
- sclang sends notifications to the address of the last request, so two clients take each other's notifications.

Each plugin gets a `SclangService` of its own, from `createSclangService` of `sclang-rpc`:

- `request` calls a method like `SclangClient.request`. It refuses `hello`, and `release` with `all`, with the code -32600. `hello` releases every handle and stops every subscription in sclang, those of the editor included.
- The service records the handles in the results and the subscriptions of the plugin, and releases them on `dispose`.
- `onReady` calls its listener with true while sclang answers. After a reconnection the page says hello again, which drops the subscriptions of the plugin. When `onReady` reports true, the plugin subscribes again.
- `on` adds a listener of a notification. The listener follows the connection to every new client.

A component reaches the service with `useSclang()` of `sclang-rpc/react`, and `useSclangReady()` follows `onReady`.

Alone in a browser, `<SclangRpcProvider bridge={window.__SCLANG_RPC__} main={plugin.main}>` makes a connection of its own, wraps it in `createSclangService`, and evaluates `main` each time sclang answers. The same rules of sclang then apply in both places. `useSclangStatus()` gives the status of that connection.

## Module Federation

`sclang-rpc-plugin/rsbuild` gives the Rsbuild plugins of each side:

- `pluginSclangRpcHost({ name })`, for the app: Module Federation without remotes in the build, since the remotes come from the catalog.
- `pluginSclangRpc()`, for a plugin. It reads the `plugin.config.ts` of the folder of the build, then:
    - Module Federation exposes `./plugin` from the generated module.
    - The manifest gets `metaData.sclangRpc`, with the version of the contract. `metaData` is the only field of the stats where Module Federation keeps extra data in the manifest.
    - The alias `sclang-rpc-plugin/definition` points to the generated module.
    - A change of `plugin.config.ts` restarts the dev server.
    - Lazy compilation is off, because its dynamic imports never resolve in a page of another origin.
    - `assetPrefix` is `auto`, so the chunks load next to the manifest.
    - The `.scd` files enter the bundle as text.
    - The `index.html` of the plugin gets `window.__SCLANG_RPC__`, with the URL of the bridge at `dev.wsPort`.
- Both put the name in the classes of the CSS Modules, unless the configuration names them itself.
- Both turn on `experiments.asyncStartup`: Module Federation starts before the entry, so the entry imports React and calls `createRoot` without an `import("./bootstrap")`.

Both sides share `react`, `react-dom`, `react-dom/client` and `sclang-rpc`, with the same `requiredVersion` and without `singleton`: a compatible version loads once. `sclang-rpc/react` imports the rest of `sclang-rpc` by the name of the package. If it imports a relative path, the bundle of a plugin gets a second copy of the client, next to the shared copy.

## The catalog

The app reads the catalog in the key `plugins` of its `config.json`, and puts it in the page as `window.__SC_APP_PLUGINS__`. An entry holds two fields:

- `id`: the name of the plugin in the messages of the app.
- `manifest`: the URL of its `mf-manifest.json`, which can be relative to the page.

The page reads the Module Federation name of the plugin in its manifest. An entry of an older `config.json` can also hold `remote`, which the app ignores.

The build of the app copies the build of the example to `plugins/example`, and a release build serves it from there.

Warning: Module Federation is not a sandbox. A plugin runs in the page of the app, with the commands of Tauri that `capabilities/default.json` allows, and it can evaluate code in sclang. Put only trusted plugins in the catalog.

## Write a plugin

The example plugin in `plugins/example` is the model. It lives outside the workspaces of sc-app, like a plugin of another repository:

- `package.json` links `sclang-rpc` as a dependency, and `sclang-rpc-plugin` and `sclang-rpc-bridge` as devDependencies, from `packages/` with `file:`. `.npmrc` keeps the rule of the repository: only versions at least 7 days old.
- `plugin.config.ts` describes the plugin, as above.
- `rsbuild.config.ts` adds `pluginSclangRpc()`, and sets the template `index.html` and the port of the dev server. With `resolve.symlinks: false`, the imports of the linked packages come from the `node_modules` of the plugin.
- `src/index.tsx` runs the plugin alone. It imports the global CSS, and calls `createRoot` on `#root` with a `SclangRpcProvider` that takes the bridge and `main`. Only `index.html` loads this module.
- `src/App.tsx` is the page of the plugin alone: the slider, and a status line with `role="status"`.
- `src/env.d.ts` holds one line, `/// <reference types="sclang-rpc-plugin/client" />`. It declares the `.scd` files, `window.__SCLANG_RPC__` and `sclang-rpc-plugin/definition`.
- `main.scd` holds the sclang side. It runs again at every new connection, so it frees what the run before created.

The slider of the example follows the control bus `~freq`, which `main.scd` maps on the frequency of its synth. It follows the bus as the slider of a `JITGui` follows its object:

- It subscribes once to `{ env: "freq" }`, with `selector: "getSynchronous"` and `dt: 0.1`. A `SkipJack` in sclang reads `~freq.getSynchronous` every 0.1 s, and the value comes with the answer of `subscribe` and with each `changed`. So a `~freq.set` from sclang moves the slider.
- `perform` of `set` writes the value, at most once per frame. An error of `set`, or of `subscribe`, shows in the note of the slider.
- An object that does not respond to `getSynchronous` gives nil, such as nil before the boot of the server, or 220 after `~freq = 220`. The slider is then disabled, and its note says that `~freq` is not a control bus. The synth keeps the bus that it reads, so the sound does not change, as in SuperCollider.
- If `getSynchronous` raises an error, such as on a freed bus or after the server quits, the error goes to the post window. The subscription stops until Cmd+., and the slider keeps its last value.
- Like a `JITGui`, the slider takes every new value, also during a drag. The value of a check can be older than the position of the drag. So at a check, about every 0.1 s, the slider can go back one step.
