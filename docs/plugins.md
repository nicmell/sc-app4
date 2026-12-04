# Plugins

A plugin is a frontend that the app loads with Module Federation, from its manifest. It exposes one module, `./plugin`, whose default export is a `PluginDefinition`. Each contribution of the definition is a parcel, which the app mounts in a slot of its window.

The design follows the document "Module Federation: come funziona e come costruire un'app a plugin "parcel" in React": a contract of parcels with the life cycle of single-spa, a catalog that the app reads at runtime, and an SDK that both sides share.

## The contract

`packages/sc-app-plugin/src/index.ts` holds the types. In short:

```ts
interface PluginDefinition {
  id: string;
  sdkVersion: 1; // SDK_VERSION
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

interface HostApi {
  apiVersion: 1;
  sclang: SclangService;
  notify(message: string, kind?: "info" | "error"): void;
}
```

- The slot `panel` is the right half of the window.
- `activate` runs once per page, before the first mount.
- When the slot shows a contribution, `load` downloads its parcel.
- `ParcelProps` gives the parcel its element, the `HostApi` and the data of the slot.
- `reactParcel(Component)` of `sc-app-plugin/react` makes a parcel of a React component. The component draws in a React root of its own, with an error boundary. An error boundary of the app does not see another root.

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
  Page->>Plugin: bootstrap(), then mount() in the element of the slot
```

A plugin that does not load appears in the output panel and in the slot, and the other plugins load anyway.

The life cycle of a parcel, as `ParcelHost` of `sc-app-plugin/host` drives it:

```mermaid
stateDiagram-v2
  [*] --> loaded: load()
  loaded --> bootstrapped: bootstrap()
  bootstrapped --> mounted: mount()
  mounted --> mounted: update(), when the data of the slot changes
  mounted --> [*]: unmount(), when the slot goes away
```

## sclang from a plugin

A plugin reaches sclang only through `host.sclang`, the connection of the page, because of two properties of the bridge:

- The bridge keeps one client at a time, and closes the old one with 4002. A plugin with a WebSocket of its own closes the connection of the editor.
- sclang sends notifications to the address of the last request, so two clients take each other's notifications.

Each plugin gets a `SclangService` of its own:

- `request` calls a method like `SclangClient.request`. It refuses `hello`, and `release` with `all`, with the code -32600. `hello` releases every handle and stops every subscription in sclang, those of the editor included.
- The service records the handles in the results and the subscriptions of the plugin, and releases them on `dispose`.
- `onReady` calls its listener with true while sclang answers. After a reconnection the page says hello again, which drops the subscriptions of the plugin. When `onReady` reports true, the plugin subscribes again.
- `on` adds a listener of a notification. The listener follows the connection to every new client.

## Module Federation

`sc-app-plugin/federation` gives the Rsbuild plugins of each side:

- `pluginScAppHost(name)`, for the app: Module Federation without remotes in the build, since the remotes come from the catalog.
- `pluginScAppRemote(name)`, for a plugin: Module Federation that exposes `./plugin` from `src/plugin.ts`. It turns off lazy compilation, whose dynamic imports never resolve in a page of another origin. It sets `assetPrefix` to `auto`, so the chunks load next to the manifest.

Both sides share `react`, `react-dom`, `react-dom/client` and `sclang-rpc`, with the same `requiredVersion` and without `singleton`: a compatible version loads once.

## The catalog

The app reads the catalog in the key `plugins` of its `config.json`, and puts it in the page as `window.__SC_APP_PLUGINS__`. An entry holds three fields:

- `id`: the name of the plugin in the messages of the app.
- `remote`: the name of the plugin in its Module Federation configuration.
- `manifest`: the URL of its `mf-manifest.json`, which can be relative to the page.

The build of the app copies the build of the example to `plugins/example`, and a release build serves it from there.

Warning: Module Federation is not a sandbox. A plugin runs in the page of the app, with the commands of Tauri that `capabilities/default.json` allows, and it can evaluate code in sclang. Put only trusted plugins in the catalog.

## Write a plugin

The example plugin in `plugins/example` is the model. It lives outside the workspaces of sc-app, like a plugin of another repository:

- `package.json` links `sc-app-plugin`, `sclang-rpc` and `sclang-rpc-bridge` from `packages/` with `file:`. `.npmrc` keeps the rule of the repository: only versions at least 7 days old.
- `rsbuild.config.ts` adds `pluginScAppRemote` with the name of the remote, and sets the port of the dev server. With `resolve.symlinks: false`, the imports of the linked packages come from the `node_modules` of the plugin.
- `src/plugin.ts` exports the `PluginDefinition`. Its `activate` evaluates `main.scd` each time sclang answers.
- `main.scd` holds the sclang side. It runs again at every new connection, so it frees what the run before created.
- `src/index.ts` imports the dev page of the CLI. The dev page loads the plugin through its own manifest, as the app does.
- `sclang-rpc-bridge.json` holds the UDP address of sclang and the port of the WebSocket, for the CLI.

The slider of the example follows the control bus `~freq`, which `main.scd` maps on the frequency of its synth:

- After the boot of the server, `~freq` turns into a bus, and `subscribe` on `{ env: "freq" }` reports the change. Until `main.scd` creates `~freq`, `subscribe` refuses it, and the slider tries again every 500 ms.
- `perform` of `getSynchronous` reads the value of the bus, and `perform` of `set` writes it, at most once per frame.
- `subscribe` compares the class and the `asString` of the object. Both stay the same for a bus, so the slider does not see a `~freq.set` from sclang.
