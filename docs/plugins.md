# Plugins

A plugin is a frontend that the app loads with Module Federation, from its manifest. Its `src/plugin.config.ts` holds a `PluginDefinition`, which Module Federation exposes as the module `./plugin`. Each contribution of the definition is a parcel, which the app mounts in a slot of its window. A plugin is also a normal Rsbuild project: its `index.html` shows it alone in a browser, for development.

The design follows two documents:

- "Module Federation: come funziona e come costruire un'app a plugin "parcel" in React". It gives the contract of parcels, with the life cycle of single-spa, and the catalog that the app reads at runtime.
- "sc-app: analisi del nuovo ordine delle dipendenze dei plugin". It gives the packages and the isolation of the plugins.

## The packages

| Package | For a plugin | What it holds |
| --- | --- | --- |
| `sclang-rpc` | dependency | The client of the RPC, the connection of a page with `connectSclang`, and the share of one user with `createSclangService`. `sclang-rpc/react` holds `SclangRpcProvider`, `useSclang` and `useSclangReady`. |
| `sclang-rpc-plugin` | devDependency | The contract and `definePlugin`. `sclang-rpc-plugin/react` holds `createParcel`. `sclang-rpc-plugin/rsbuild` holds the Rsbuild plugins of the app and of a plugin. |
| `sclang-rpc-bridge` | devDependency | The CLI: the Node bridge next to the dev server of the plugin, and sclang. Its README holds the commands. |

A bundler copies the code of `sclang-rpc-plugin` into the plugin, so it needs to be only a devDependency.

## The contract

`packages/sclang-rpc-plugin/src/index.ts` holds the types. In short:

```ts
interface PluginDefinition {
  id: string;
  sdkVersion: 1; // SDK_VERSION, which definePlugin adds
  contributions: Contribution[];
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

- The slot `panel` is the right half of the window.
- `definePlugin(definition)` returns the definition with `sdkVersion`. The app refuses a plugin built for another version of the contract.
- `activate` runs once per page, before the first mount.
- When the slot shows a contribution, `load` downloads its parcel.
- `ParcelProps` gives the parcel its element, the prefix of the ids of its React root, the `HostApi` and the data of the slot.
- `createParcel(Component)` of `sclang-rpc-plugin/react` makes a parcel of a React component. The component draws in a React root of its own, under an error boundary and a `SclangRpcProvider` with `host.sclang`. An error boundary of the app does not see another root.

## Loading

```mermaid
sequenceDiagram
  participant Page as Page of the app
  participant MF as Module Federation runtime
  participant Files as Files of the plugin
  participant Plugin as PluginDefinition
  Page->>MF: registerRemotes with the catalog
  Page->>MF: loadRemote of remote/plugin
  MF->>Files: mf-manifest.json, then the remote entry
  MF->>MF: share react, react-dom, react-dom/client and sclang-rpc
  MF-->>Page: the module ./plugin
  Page->>Page: check sdkVersion
  Page->>Plugin: activate(host), with a SclangService of its own
  Page->>Plugin: contribution.load()
  Plugin-->>Page: the parcel
  Page->>Plugin: bootstrap(), then mount() in a new element of the slot, with a prefix of ids of its own
```

A plugin that does not load appears in the output panel and in the slot, and the other plugins load anyway.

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
- Global CSS: rule: only `bootstrap.tsx` imports it, and the app never loads that module. The CSS of the components goes in CSS Modules.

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

A component reaches the service with `useSclang()` of `sclang-rpc/react`, and `useSclangReady()` follows `onReady`. Alone in a browser, the plugin wraps its own connection in `createSclangService` too, so the same rules apply in both places.

## Module Federation

`sclang-rpc-plugin/rsbuild` gives the Rsbuild plugins of each side:

- `pluginSclangRpcHost({ name })`, for the app: Module Federation without remotes in the build, since the remotes come from the catalog.
- `pluginSclangRpc({ name, sclang, wsPort })`, for a plugin:
    - Module Federation exposes `./plugin` from `src/plugin.config.ts`.
    - Lazy compilation is off, because its dynamic imports never resolve in a page of another origin.
    - `assetPrefix` is `auto`, so the chunks load next to the manifest.
    - The `.scd` files enter the bundle as text.
    - The `index.html` of the plugin gets `window.__SCLANG_RPC__`, with the URL of the bridge at `wsPort`.
    - `sclang` and `wsPort` go to the CLI through `api.expose`. A missing option takes its default: `127.0.0.1:57120` and `57131`.
- Both put the name in the classes of the CSS Modules, unless the configuration names them itself.

Both sides share `react`, `react-dom`, `react-dom/client` and `sclang-rpc`, with the same `requiredVersion` and without `singleton`: a compatible version loads once. `sclang-rpc/react` imports only types from the rest of `sclang-rpc`. If it imports a value from there, the bundle of a plugin gets a second copy of the client, next to the shared copy.

## The catalog

The app reads the catalog in the key `plugins` of its `config.json`, and puts it in the page as `window.__SC_APP_PLUGINS__`. An entry holds three fields:

- `id`: the name of the plugin in the messages of the app.
- `remote`: the name of the plugin in its Module Federation configuration.
- `manifest`: the URL of its `mf-manifest.json`, which can be relative to the page.

The build of the app copies the build of the example to `plugins/example`, and a release build serves it from there.

Warning: Module Federation is not a sandbox. A plugin runs in the page of the app, with the commands of Tauri that `capabilities/default.json` allows, and it can evaluate code in sclang. Put only trusted plugins in the catalog.

## Write a plugin

The example plugin in `plugins/example` is the model. It lives outside the workspaces of sc-app, like a plugin of another repository:

- `package.json` links `sclang-rpc` as a dependency, and `sclang-rpc-plugin` and `sclang-rpc-bridge` as devDependencies, from `packages/` with `file:`. `.npmrc` keeps the rule of the repository: only versions at least 7 days old.
- `rsbuild.config.ts` adds `pluginSclangRpc`, with the name of the remote, the address of sclang and the port of the WebSocket. It sets the template `index.html` and the port of the dev server. With `resolve.symlinks: false`, the imports of the linked packages come from the `node_modules` of the plugin.
- `src/plugin.config.ts` holds the `PluginDefinition`, written with `definePlugin`. It runs in the browser, unlike `rsbuild.config.ts`, because Module Federation bundles it as `./plugin`. Its `activate` evaluates `main.scd` each time sclang answers. Its contribution imports `createParcel` and the slider only in `load`. When a slot shows the contribution, the app downloads them.
- `src/index.ts` only imports `bootstrap.tsx`, after the startup of Module Federation, which shares React.
- `src/bootstrap.tsx` runs the plugin alone. It imports the global CSS, connects to the bridge of `window.__SCLANG_RPC__`, and gives `activate` a `HostApi` that writes to the console. Then it calls `createRoot` on `#root`. Only `index.html` loads this module.
- `src/App.tsx` is the page of the plugin alone: the slider, and a status line with `role="status"`.
- `main.scd` holds the sclang side. It runs again at every new connection, so it frees what the run before created.

The slider of the example follows the control bus `~freq`, which `main.scd` maps on the frequency of its synth:

- After the boot of the server, `~freq` turns into a bus, and `subscribe` on `{ env: "freq" }` reports the change. Until `main.scd` creates `~freq`, `subscribe` refuses it, and the slider tries again every 500 ms.
- `perform` of `getSynchronous` reads the value of the bus, and `perform` of `set` writes it, at most once per frame. An error of `set` shows in the note of the slider.
- `subscribe` compares the class and the `asString` of the object. Both stay the same for a bus, so the slider does not see a `~freq.set` from sclang.
