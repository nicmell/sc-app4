# Plugins

A plugin is a frontend that the app loads with Module Federation, from its manifest. The `plugin.config.ts` at the root of the plugin describes it. The build reads that file in Node, and generates the module `./plugin`, which Module Federation exposes. Each contribution of the plugin is a React component, which the app renders in a slot of its window, in its own React tree. A plugin is also a normal Rsbuild project: its `index.html` shows it alone in a browser, for development.

The design follows two documents:

- "Module Federation: come funziona e come costruire un'app a plugin "parcel" in React". It gives the catalog that the app reads at runtime. The app no longer follows its contract of parcels, where each parcel has a React root of its own. A provider and an error boundary of the app reach only the components of their own tree.
- "sc-app: analisi del nuovo ordine delle dipendenze dei plugin". It gives the packages, the isolation of the plugins and the static configuration.

## The packages

| Package | For a plugin | What it holds |
| --- | --- | --- |
| `sclang-rpc` | dependency | The client of the RPC, the connection of a page with `connectSclang`, and the share of one user with `createSclangService`. `sclang-rpc/react` holds `SclangRpcProvider`, `useSclang` and `useSclangReady`. |
| `sclang-rpc-plugin` | devDependency | `definePlugin` and the contract. `sclang-rpc-plugin/rsbuild` holds the Rsbuild plugins of the app and of a plugin. `sclang-rpc-plugin/client` holds the types of a plugin, such as `SCLANG_RPC_URL`. |
| `sclang-rpc-bridge` | devDependency | The CLI: the Node bridge next to the dev server of the plugin, and sclang. Its README holds the commands. |

No code of `sclang-rpc-plugin` runs in the page of the plugin: `plugin.config.ts` and the build use it in Node. So it is a devDependency, like `sclang-rpc-bridge`.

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
- `main` is the path of the sclang code of the plugin. The app evaluates it at its start. Alone in a browser, the plugin does not: the developer evaluates it in an editor.
- Each contribution names a slot, a title, and the path of a module whose default export is a React component. The slot `panel` is the right half of the window.
- `dev` holds the bridge of the plugin in development: the UDP address of sclang and the port of the WebSocket. A missing value takes its default, `127.0.0.1:57120` and `57131`.
- `definePlugin` returns the configuration as it is, with its types, like `defineConfig` of Rsbuild.
- The file runs in Node, so it must not import the components or their CSS. The paths are relative to the root of the plugin.
- `rsbuild.config.ts` imports the file, and passes its default export to `pluginSclangRpc`. The CLI reads the same file, for the address of sclang and the port of its bridge.
- `pluginSclangRpc` checks the configuration, and names its problems with the path of the file: a contribution that appears twice, an unknown slot, a component or a `main` that does not exist, a value of `dev` that is not valid.

## The generated module

From the configuration, `pluginSclangRpc` writes the module `./plugin` to `node_modules/.cache/sclang-rpc-plugin/plugin.js`. The module holds the `PluginDefinition` that the app loads:

```ts
interface PluginDefinition {
  id: string;
  contributions: Contribution[];
  main?: string; // the text of main.scd
}

interface Contribution {
  id: string;
  slot: "panel";
  title: string;
  load(): Promise<{ default: ComponentType }>;
}
```

- `load` imports the module of the component of the contribution. When a slot first shows the contribution, the app downloads it.
- The app renders the default export of that module in its own React tree, as the next section shows.
- `main` holds the text of the sclang code. The module imports the file as an asset module, so the dev server watches it with the rest of the bundle.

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
  MF->>MF: share react, react-dom, react-dom/client, sclang-rpc and sclang-rpc/react
  MF-->>Page: the module ./plugin
  Page->>Page: at the first answer of sclang, evaluate the main of each plugin, in the order of the catalog
  Page->>Plugin: contribution.load(), when the slot first shows it
  Plugin-->>Page: the module of the component
  Page->>Page: render the component in the slot, inside an error boundary
```

A plugin built for another version of the contract stops before its code runs. A plugin that does not load appears in the output panel and in the slot, and the other plugins load anyway. A component that fails to load or to render shows its error in its place.

The page evaluates the `main` of each plugin once, at the first answer of sclang. An error goes to the output panel, and the next `main` runs anyway. A reconnection to the bridge does not evaluate them again, and a reload of the page does. `evaluateMains` in `src/plugins/mains.ts` does it.

`PluginSlot` in `src/plugins/PluginSlot.tsx` renders each contribution. React mounts and unmounts the component with the slot. The StrictMode of the app applies to it: in development, React mounts it, unmounts it, and mounts it again.

## Isolation in the page of the app

A contribution renders in the React tree of the app, without a Shadow DOM or an iframe. The app and `sclang-rpc-plugin` do the mechanical part of the isolation. The rest are rules for the author of a plugin, which nothing checks:

- Errors: the app wraps each contribution in an error boundary. An error of its load or of its render shows in its place, and the rest of the page keeps running.
- Element: the component renders inside an element of the slot, whose `data-plugin` names the contribution. Rule: the components use refs, and never look for elements in `document`. In the app, `#root` is the root of the app.
- Ids: in one React tree, each `useId` gives an id of its own. Rule: the components take their ids from `useId`, never as literal text.
- Classes: the Rsbuild plugins put the Module Federation name in the classes of the CSS Modules, such as `sc_app_example__slider-wFznOB`. css-loader hashes only the path of the file and the name of the class. Without the name, two plugins built apart give `.root` of `src/App.module.css` the same class.
- Global CSS: rule: only `src/index.tsx`, the entry of the page alone, imports it. The app never loads that module. The CSS of the components goes in CSS Modules.

Three things stay shared, on purpose:

- The theme: `color`, `font-family` and the CSS variables of the app reach the components by inheritance.
- Portals: a dialog in `document.body` stays in the page of the app, and keeps the CSS of its plugin.
- Tests: the driver of run-sc-app finds the elements of a component with `document.querySelector`.

## sclang from a plugin

A plugin in the app reaches sclang only through the connection of the page, because of two properties of the bridge:

- The bridge keeps one client at a time, and closes the old one with 4002. A plugin with a WebSocket of its own closes the connection of the editor.
- sclang sends notifications to the address of the last request, so two clients take each other's notifications.

The page gives the plugins one `SclangService`, from `createSclangService` of `sclang-rpc`. `main.tsx` puts it in the `SclangRpcProvider` at the root of the page, and no other provider wraps a plugin:

- `request` calls a method like `SclangClient.request`. It refuses `hello`, and `release` with `all`, with the code -32600. `hello` releases every handle and stops every subscription in sclang, those of the editor included.
- The service records the handles in the results and the subscriptions of the plugins, and releases them on `dispose`. The page never calls `dispose`, because the plugins stay for the life of the page.
- `onReady` calls its listener with true while sclang answers. After a reconnection the page says hello again, which drops the subscriptions of the plugins. When `onReady` reports true, a plugin subscribes again.
- `on` adds a listener of a notification. The listener follows the connection to every new client.

A component reaches the service with `useSclang()` of `sclang-rpc/react`, and `useSclangReady()` follows `onReady`.

Alone in a browser, the `App.tsx` of the plugin makes the connection of its page, and gives a service over it to the provider:

```tsx
const connection = connectSclang({ url: SCLANG_RPC_URL });
const service = createSclangService(connection);

export default function App() {
  return <SclangRpcProvider service={service}>{/* the components */}</SclangRpcProvider>;
}
```

- `SCLANG_RPC_URL` is the URL of the bridge. `pluginSclangRpc` defines it with `source.define`, from `dev.wsPort` of the configuration. The bridge of the CLI reads the same `plugin.config.ts`, so the page and the bridge use one port.
- `App.tsx` makes the connection once, at the load of its module. A second connection takes the bridge from the first.
- `connection.onStatus` gives the status of the connection, for the status line of the page.
- The same rules of sclang then apply in both places.

## Module Federation

`sclang-rpc-plugin/rsbuild` gives the Rsbuild plugins of each side:

- `pluginSclangRpcHost({ name })`, for the app: Module Federation without remotes in the build, since the remotes come from the catalog.
- `pluginSclangRpc(config)`, for a plugin. It takes the default export of `plugin.config.ts`, then:
    - Module Federation exposes `./plugin` from the generated module.
    - The manifest gets `metaData.sclangRpc`, with the version of the contract. `metaData` is the only field of the stats where Module Federation keeps extra data in the manifest.
    - The page alone gets `SCLANG_RPC_URL`, the URL of the bridge at `dev.wsPort`, through `source.define`.
    - A change of `plugin.config.ts` restarts the dev server.
    - Lazy compilation is off, because its dynamic imports never resolve in a page of another origin.
    - The `.scd` files enter the bundle as text.
    - `assetPrefix` is `auto`, so the chunks load next to the manifest.
- Both put the name in the classes of the CSS Modules, unless the configuration names them itself.
- Both turn on `experiments.asyncStartup`: Module Federation starts before the entry, so the entry imports React and calls `createRoot` without an `import("./bootstrap")`.

Both sides share `react`, `react-dom`, `react-dom/client`, `sclang-rpc` and `sclang-rpc/react`, with the same `requiredVersion` and without `singleton`: a compatible version loads once. `sclang-rpc/react` holds the context of `SclangRpcProvider`. `useSclang` in a plugin finds the provider of the app only in the same copy. With a copy of its own, it throws `useSclang needs a SclangRpcProvider above the component`.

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
- `rsbuild.config.ts` imports `plugin.config.ts`, and adds `pluginSclangRpc(plugin)`. It also sets the template `index.html` and the port of the dev server. With `resolve.symlinks: false`, the imports of the linked packages come from the `node_modules` of the plugin.
- `src/index.tsx` runs the plugin alone. It imports the global CSS, and renders `App` on `#root`. Only `index.html` loads this module.
- `src/App.tsx` is the page of the plugin alone. It makes the connection of the page, as above, and shows the slider and a status line with `role="status"`.
- `src/env.d.ts` holds one line, `/// <reference types="sclang-rpc-plugin/client" />`. It gives the types of Rsbuild, such as those of the CSS Modules, and `SCLANG_RPC_URL`.
- `main.scd` holds the sclang side, and `plugin.config.ts` names it in `main`. The app evaluates it at its start. Alone in a browser, the developer evaluates it in an editor, such as SC IDE. It frees what the run before created, so it can run again.

The slider of the example follows the control bus `~freq`, which `main.scd` maps on the frequency of its synth. It follows the bus as the slider of a `JITGui` follows its object:

- It subscribes once to `{ env: "freq" }`, with `selector: "getSynchronous"` and `dt: 0.1`. A `SkipJack` in sclang reads `~freq.getSynchronous` every 0.1 s, and the value comes with the answer of `subscribe` and with each `changed`. So a `~freq.set` from sclang moves the slider.
- `perform` of `set` writes the value, at most once per frame. An error of `set`, or of `subscribe`, shows in the note of the slider.
- An object that does not respond to `getSynchronous` gives nil, such as nil before `main.scd` runs, or 220 after `~freq = 220`. The slider is then disabled, and its note says that `~freq` is not a control bus. The synth keeps the bus that it reads, so the sound does not change, as in SuperCollider.
- If `getSynchronous` raises an error, such as on a freed bus or after the server quits, the error goes to the post window. The subscription stops until Cmd+., and the slider keeps its last value.
- Like a `JITGui`, the slider takes every new value, also during a drag. The value of a check can be older than the position of the drag. So at a check, about every 0.1 s, the slider can go back one step.
