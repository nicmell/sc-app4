# Plugins

A plugin is a frontend that the app loads as a library, from its plugins folder. The `plugin.config.ts` at the root of the plugin describes it. The command `sclang-rpc-bridge lib` reads that file in Node, generates the module `./plugin`, and builds it into one ES module with its `manifest.json`. Each widget of the plugin is a React component, which the app renders in a slot of its window, in its own React tree. A plugin is also a normal Rsbuild project: its `index.html` shows it alone in a browser, for development.

The design follows three documents:

- "Module Federation: come funziona e come costruire un'app a plugin "parcel" in React". It gave the catalog that the app read at runtime, through Module Federation, which the app no longer uses. The app no longer follows its contract of parcels either, where each parcel has a React root of its own. A provider and an error boundary of the app reach only the components of their own tree.
- "sc-app: analisi del nuovo ordine delle dipendenze dei plugin". It gives the packages, the isolation of the plugins and the static configuration.
- [plans/roadmap.md](../plans/roadmap.md): the plugins as libraries in the plugins folder, and the next phases.

## The packages

| Package | For a plugin | What it holds |
| --- | --- | --- |
| `sclang-rpc` | dependency | The client of the RPC, the connection of a page with `connectSclang`, and the share of one user with `createSclangService`. `sclang-rpc/react` holds `SclangRpcProvider`, `useSclang` and `useSclangReady`. |
| `sclang-rpc-bridge` | devDependency | The tools of a plugin. `sclang-rpc-bridge/plugin` holds `definePlugin` and the contract. `sclang-rpc-bridge/rsbuild` holds the Rsbuild plugin of the page alone. `sclang-rpc-bridge/client` holds the types of a plugin, such as `SCLANG_RPC_URL`. The CLI builds the page alone with its server, and the library of the plugin for the app. It also runs the bridge, through its addon, next to the dev server of the plugin, and sclang. Its README holds the commands. |

No code of `sclang-rpc-bridge` runs in the page of the plugin: `plugin.config.ts`, the build and the CLI use it in Node. So it is a devDependency.

## plugin.config.ts

```ts
import { definePlugin } from "sclang-rpc-bridge/plugin";

export default definePlugin({
  id: "example",
  main: "main.scd",
  widgets: [{ id: "example.slider", slot: "panel", title: "Example", component: "./src/Slider.tsx" }],
  bridge: { sclang: "127.0.0.1:57120", port: 57131 },
});
```

- `id` names the plugin in the messages of the app. It also names its folder in the plugins folder of the app, and prefixes the classes of its CSS Modules. It holds lowercase letters, digits and dashes, with a letter first.
- `main` is the path of the sclang code of the plugin. The app evaluates it at the first answer of each new sclang. Alone in a browser, the plugin does not: the developer evaluates it through the stdin of `sclang-rpc-bridge dev`.
- Each widget names a slot, a title, and the path of a module whose default export is a React component. The slot `panel` is the right half of the window.
- `bridge` holds the bridge of the plugin: the UDP address of sclang, the port of the WebSocket, and `lsp`, the channel of the language server, with `enabled` and `port`. The CLI and the page alone use it. A missing value takes its default: `127.0.0.1:57120`, `57131`, and `{ enabled: true, port: 57132 }`. [The bridge](bridge.md) describes the channel.
- `definePlugin` returns the configuration as it is, with its types, like `defineConfig` of Rsbuild.
- The file runs in Node, so it must not import the components or their CSS. The paths are relative to the root of the plugin.
- `rsbuild.config.ts` imports the file, and passes its default export to `pluginSclangRpc`. The CLI reads the same file, for the library and for its bridge.
- `pluginSclangRpc` and `lib` check the configuration, and name its problems with the path of the file. Examples are an id that is not valid, a widget that appears twice and an unknown slot. Others are a component or a `main` that does not exist, and a value of `bridge` that is not valid. A widget must hold its id, its title and its component as strings, and `main` must be a string. A file with an old key gets an error that names the new one, such as `dev is now bridge` or `contributions is now widgets`.

## The generated module

From the configuration, `sclang-rpc-bridge lib` writes the module `./plugin` to `node_modules/.cache/sclang-rpc-bridge/plugin.js`, the entry of the library. The module holds the `PluginDefinition` that the app loads:

```ts
interface PluginDefinition {
  id: string;
  widgets: Widget[];
  main?: string; // the text of main.scd
}

interface Widget {
  id: string;
  slot: "panel";
  title: string;
  load(): Promise<{ default: ComponentType }>;
}
```

- `load` gives the module of the component of the widget. The generated module imports every component, so the library is one file, with no chunk to load.
- The app renders the default export of that module in its own React tree, as the next sections show.
- `main` holds the text of the sclang code. The module imports the file as an asset module.

## The library

`sclang-rpc-bridge lib` builds the library with `createRslib` of Rslib, in `dist/lib`. With `--watch`, it builds the library again at each change, and leaves the folder as it is until it writes over its files.

- `index.js` is one ES module for the web, whose default export is the `PluginDefinition`. The CSS of the CSS Modules goes into it. When the module runs, it puts that CSS in `document.head`. So the app needs no list of CSS files.
- `manifest.json` holds `id`, `sdkVersion`, the version of the contract, and `entry`, the path of `index.js`.
- The library takes the shared modules from the page, and bundles every other dependency.
- The build takes the keys of the `rsbuild.config.ts` of the plugin that its components need: `plugins`, `resolve`, `source`, `tools`, and the options of the CSS Modules. So `pluginReact`, an alias or a loader of the page applies to the library too.
- The keys that serve only the page stay out: `source.entry`, `source.preEntry`, `tools.htmlPlugin`, and the others, such as `html` and `server`.
- `pluginSclangRpc` changes nothing in a build of Rslib. So the library gets neither `SCLANG_RPC_URL` nor the folder `dist/frontend`.
- The build reads the `.env` files of production, as `build` does. So `import.meta.env.PUBLIC_*` has the same value in the library and in the page.
- `lib` loads `plugin.config.ts`, `rsbuild.config.ts` and the `.env` files once. Under `--watch`, a change of one of them needs a new start.
- Without `rsbuild.config.ts`, `lib` fails, and so do `dev` and `build`. A library without the `pluginReact` of that file needs a global `React`, which the app does not give.

The shared modules are `SHARED_MODULES` of the contract: `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime`, `sclang-rpc` and `sclang-rpc/react`. The library reads each one from the registry `globalThis.__SC_APP_SHARED__`, which the page fills before the first import. The page needs the registry for two reasons:

- An ES module that imports `react` does not load in the page, because no import map resolves the name.
- `sclang-rpc/react` holds the context of `SclangRpcProvider`. `useSclang` in a plugin finds the provider of the app only in the same copy. With a copy of its own, it throws `useSclang needs a SclangRpcProvider above the component`. A second copy of React also breaks the hooks.

The type of the registry in `src/plugins/shared.ts` names every shared module, so `tsc` refuses a missing one. A plugin gets the copies of the app, whatever versions it was built against. The version of the contract covers their API.

## The plugins folder

At its start, the server of the app lists the folders of its plugins folder that hold a `manifest.json`. It sorts them by name. It keeps the list in memory, and answers it at `GET /plugins/`. The page gets the URL of the list as `window.__SC_APP_PLUGINS_URL__`. [The app](app.md) gives the place of the folder. An entry holds two fields:

- `id`: the name of the folder, which is the id of the plugin.
- `url`: the URL of the folder on the server of the app, such as `http://127.0.0.1:57131/plugins/example/`.

The app lists the folder at its start. So a new plugin needs a new start of the app, and a new build of a plugin needs only a reload of the window.

- A copy of the `dist/lib` of a plugin in `plugins/<id>` of the app directory installs it. No command of the CLI installs a plugin.
- Under `npm run tauri dev`, `appdir/plugins/example` is a link to the `dist/lib` of the example. `npm run dev:tauri` makes the link, and builds the library once, then again at each change.
- A new release app has no plugins. Copy the `dist/lib` of one to `~/Library/Application Support/com.nick.sc-app/plugins/<id>`. A copy that keeps the name `lib` fails: the folder must hold the id of the plugin.

Warning: a library is not a sandbox. A plugin runs in the page of the app, with the commands of Tauri that `capabilities/default.json` allows, and it can evaluate code in sclang. Put only trusted plugins in the plugins folder.

## Loading

```mermaid
sequenceDiagram
  participant Page as Page of the app
  participant Server as Server of the app
  participant Plugin as PluginDefinition
  Page->>Server: GET /plugins/, the list of the plugins
  Page->>Page: put the shared modules in globalThis.__SC_APP_SHARED__
  Page->>Server: manifest.json of each plugin
  Page->>Page: check sdkVersion, id and entry
  Page->>Server: import() of the library
  Server-->>Page: the module, which puts its CSS in the page
  Page->>Page: at the first answer of sclang, evaluate the main of each plugin, in the order of the ids
  Page->>Plugin: widget.load(), when the slot first shows it
  Plugin-->>Page: the module of the component
  Page->>Page: render the component in the slot, inside an error boundary
```

A plugin built for another version of the contract stops before its code runs. A plugin that does not load appears in the output panel and in the slot, and the other plugins load anyway. A component that fails to load or to render shows its error in its place. `checkCatalog` and `checkManifest` in `src/plugins/manifest.ts` check the list and each manifest. `fetchCatalog` and `loadPlugins` in `src/plugins/load.ts` fetch the list and import the libraries.

The page evaluates the `main` of each plugin at the first answer of each new sclang, by its pid. An error goes to the output panel, and the next `main` runs anyway. A reconnection to the same sclang does not evaluate them again. A reload of the page does, and so does a new sclang, after a stop and a start. `evaluateMains` in `src/plugins/mains.ts` does it.

`PluginSlot` in `src/plugins/PluginSlot.tsx` renders each widget. React mounts and unmounts the component with the slot. The StrictMode of the app applies to it: in development, React mounts it, unmounts it, and mounts it again.

## Isolation in the page of the app

A widget renders in the React tree of the app, without a Shadow DOM or an iframe. The app and `sclang-rpc-bridge` do the mechanical part of the isolation. The rest are rules for the author of a plugin, which nothing checks:

- Errors: the app wraps each widget in an error boundary. An error of its load or of its render shows in its place, and the rest of the page keeps running.
- Element: the component renders inside an element of the slot, whose `data-plugin` names the widget. Rule: the components use refs, and never look for elements in `document`. In the app, `#root` is the root of the app.
- Ids: in one React tree, each `useId` gives an id of its own. Rule: the components take their ids from `useId`, never as literal text.
- Classes: the build puts the id of the plugin in the classes of the CSS Modules, such as `example__slider-wFznOB`. css-loader hashes only the path of the file and the name of the class. Without the id, two plugins built apart give `.root` of `src/App.module.css` the same class.
- Global CSS: rule: only `src/index.tsx`, the entry of the page alone, imports it. The app never loads that module. The CSS of the components goes in CSS Modules.
- Names in sclang: the mains of all the plugins run in one interpreter, so two plugins that use `~freq` take each other's value. Rule: a plugin names its objects in sclang after its id. The example, the only plugin, keeps `~freq`.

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

- `SCLANG_RPC_URL` is the URL of the bridge. `pluginSclangRpc` defines it with `source.define`, from `bridge.port` of the configuration. The bridge of the CLI reads the same `plugin.config.ts`, so the page and the bridge use one port.
- `App.tsx` makes the connection once, at the load of its module. A second connection takes the bridge from the first.
- When the page connects, the bridge starts sclang, in the folder of the CLI. After the page goes, sclang runs for 5 s, then stops, so a reload keeps it.
- `connection.onStatus` gives the status of the connection, for the status line of the page. `connection.start()` and `connection.stop()` start and stop sclang.
- The same rules of sclang then apply in both places.

## The page alone and its server

`sclang-rpc-bridge build` builds the page alone with the `rsbuild.config.ts` of the plugin, into `dist/frontend`. It also builds its server, into `dist/server/index.mjs`:

- The server is one bundle, which loads the addon of the bridge from `dist/native`. It imports only the modules of Node and that addon. So `dist` runs in any folder, with no `node_modules`, on the OS and the CPU that built it.
- `node dist/server/index.mjs` starts the bridge on 127.0.0.1, at `bridge.port`, for sclang at `bridge.sclang`. If `bridge.lsp` has the channel on, the bridge opens it too. On the same port it serves the page with `ServeDir`: open `http://127.0.0.1:57131/` for the example. [The bridge](bridge.md) gives the headers of the files.
- The configuration of the bridge comes from `plugin.config.ts` at the build. When the page connects, the bridge starts sclang, `SCLANG` or the sclang of SuperCollider.app, in the folder of the server process. The server does not evaluate `main.scd`, and reads no stdin.
- `sclang-rpc-bridge build --frontend-only` builds only the page. Another server then serves it, and a bridge runs apart, such as the one of the app or of `sclang-rpc-bridge dev`.

`sclang-rpc-bridge/rsbuild` gives `pluginSclangRpc(config)`, the Rsbuild plugin of the page of a plugin alone. It takes the default export of `plugin.config.ts`, then:

- The page alone gets `SCLANG_RPC_URL`, the URL of the bridge at `bridge.port`, through `source.define`.
- A change of `plugin.config.ts` restarts the dev server.
- The classes of the CSS Modules get the id of the plugin, as in the library, unless the configuration names them itself.
- The build goes to `dist/frontend`, next to the library in `dist/lib`, unless the configuration names a folder.

## Write a plugin

The example plugin in `plugins/example` is the model. It lives outside the workspaces of sc-app, like a plugin of another repository:

- `package.json` links `sclang-rpc` as a dependency, and `sclang-rpc-bridge` as a devDependency, from `packages/` with `file:`. `.npmrc` keeps the rule of the repository: only versions at least 7 days old.
- Its script `build` builds the page alone, its server and the library. `lib` builds only the library, and passes its options, such as `--watch`, to `sclang-rpc-bridge lib`.
- `plugin.config.ts` describes the plugin, as above.
- `rsbuild.config.ts` adds `pluginReact()`, and `pluginSclangRpc(plugin)` with the default export of `plugin.config.ts`. The file also sets the template `index.html` and the port of the dev server. `lib` builds the library with its plugins too. With `resolve.symlinks: false`, the imports of the linked packages come from the `node_modules` of the plugin, so the page alone has one copy of React.
- `src/index.tsx` runs the plugin alone. It imports the global CSS, and renders `App` on `#root`. Only `index.html` loads this module.
- `src/App.tsx` is the page of the plugin alone. It makes the connection of the page, as above, and shows the slider and a status line with `role="status"`.
- `src/env.d.ts` holds one line, `/// <reference types="sclang-rpc-bridge/client" />`. It gives the types of Rsbuild, such as those of the CSS Modules, and `SCLANG_RPC_URL`.
- `main.scd` holds the sclang side, and `plugin.config.ts` names it in `main`. The app evaluates it at the first answer of each new sclang. Alone in a browser, the developer evaluates it through the stdin of `npm run dev`. It frees what the run before created, so it can run again. Its synth has an amplitude of 0, so the tests make no sound.

The slider of the example follows the control bus `~freq`, which `main.scd` maps on the frequency of its synth. It follows the bus as the slider of a `JITGui` follows its object:

- It subscribes once to `{ env: "freq" }`, with `selector: "getSynchronous"` and `dt: 0.1`. A `SkipJack` in sclang reads `~freq.getSynchronous` every 0.1 s, and the value comes with the answer of `subscribe` and with each `changed`. So a `~freq.set` from sclang moves the slider.
- `perform` of `set` writes the value, at most once per frame. An error of `set`, or of `subscribe`, shows in the note of the slider.
- An object that does not respond to `getSynchronous` gives nil, such as nil before `main.scd` runs, or 220 after `~freq = 220`. The slider is then disabled, and its note says that `~freq` is not a control bus. The synth keeps the bus that it reads, so the sound does not change, as in SuperCollider.
- If `getSynchronous` raises an error, such as on a freed bus or after the server quits, the error goes to the post window. The subscription stops until Cmd+., and the slider keeps its last value.
- Like a `JITGui`, the slider takes every new value, also during a drag. The value of a check can be older than the position of the drag. So at a check, about every 0.1 s, the slider can go back one step.
