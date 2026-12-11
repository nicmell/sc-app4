# Plugins

A plugin is a frontend that the app loads as a library, from its plugins folder. The `plugin.config.ts` at the root of the plugin describes it. Under `sclang-rpc-cli lib`, the CLI reads that file in Node. It builds the library as a remote of Module Federation: a bundle that a page loads at runtime. Each widget is an expose of the remote, a module that the page loads by name, and `mf-manifest.json` names them. Each widget of the plugin is a React component, which the app renders in the plugin panel of its window, in its own React tree. A plugin is also a normal Rsbuild project: under `sclang-rpc-cli dev`, its `index.html` shows it alone in a browser, for development.

The design follows three documents:

- "Module Federation: come funziona e come costruire un'app a plugin "parcel" in React". It gave the catalog that the app read at runtime, through Module Federation. The library of a plugin is a remote of Module Federation again, and the page loads it with the runtime of Module Federation alone. The app does not follow the contract of parcels of the document, where each parcel has a React root of its own. A provider and an error boundary of the app reach only the components of their own tree.
- "sc-app: analisi del nuovo ordine delle dipendenze dei plugin". It gives the packages, the isolation of the plugins and the static configuration.
- [plans/roadmap.md](../plans/roadmap.md): the plugins as libraries in the plugins folder, and the next phases.

## The packages

| Package                                           | For a plugin  | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sclang-rpc`                                      | dependency    | The client of the RPC, the connection of a page with `connectSclang`, and the share of one user with `createSclangService`. `sclang-rpc/react` holds `SclangRpcProvider`, `useSclang` and `useSclangReady`.                                                                                                                                                                                                                                                                     |
| `sclang-rpc-cli`                                  | devDependency | The CLI of a plugin: `sclang-rpc-cli dev`, `build` and `lib`. It runs Rsbuild and Rslib with the configuration files of the plugin. It adds `pluginBridge` to the page alone, and builds the library with the plugin of Module Federation and `pluginLibrary`. `sclang-rpc-cli/plugin` holds `definePlugin`, `defineWidget` and the contract. `sclang-rpc-cli/client` holds the types of a plugin, such as `SCLANG_RPC_URL`. Its README describes the commands and the plugins. |
| `ui-components`                                   | dependency    | The shared UI: the controls of audio/ui with their label, parts of its own, and parts of shadcn/ui and audio/ui as they are. Its README lists them. The sheet `ui-components/styles.css` holds the tokens of the light and the dark variant. In the app, a plugin takes the copy of the page. Its README describes the components and the theme.                                                                                                                                |
| `@rsbuild/core`, `@rslib/core` and `@rstest/core` | devDependency | Rsbuild, Rslib and Rstest, which the configuration files of the plugin import. The CLI takes Rsbuild and Rslib as peers. Through the `portal:` link of a plugin of sc-app, Node resolves them from the root of sc-app. So a new version goes to the root and to the plugins. `rstest` runs the tests.                                                                                                                                                                           |

No code of `sclang-rpc-cli` runs in the page of the plugin: the CLI and `plugin.config.ts` use it in Node. So it is a devDependency.

## plugin.config.ts

The `plugin.config.ts` of `template`:

```ts
import { definePlugin } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "template",
  widgets: {
    widget: {
      title: "Template",
      component: async () => await import("./src/Widget.tsx"),
    },
  },
});
```

- `id` names the plugin in the messages of the app. It also names its folder in the plugins folder of the app and its remote, and prefixes the classes of its CSS Modules. It holds lowercase letters, digits and dashes, with a letter first.
- `includePaths` lists the folders of the sclang code of the plugin, relative to its root, such as `["sclang"]` in `displays`. The library holds a copy of each, and the app starts sclang with `--include-path` for each copy. So sclang compiles their classes, and `API.load` of the RPC quark loads their `apis/*.rpc.scd` files. Alone in a browser, the developer starts sclang with the same include paths.
- Warning: `Quarks.install` and `Quarks.uninstall` write the include paths of sclang into `sclang_conf.yaml`, those of `--include-path` too. Run in the app, or in `yarn sclang <id>`, they store the folders of the plugins there. Every sclang then compiles those classes, SC IDE too, and `yarn sclang <id>` fails on duplicate classes. Install quarks from a sclang without `--include-path`, such as SC IDE.
- `widgets` holds the widgets by their ids. Without a `layout.json`, the panel on the right of the window shows them in this order. Each widget names a title and its component: a function that imports a module whose default export is a React component. A widget can also name its fields and its default props, as "Fields and default props" describes.
- An id starts with a letter, and holds letters, digits, `.`, `_` and `-`. In an object, the keys that look like integers come before the others, so an id such as `42` comes first in the panel. The type of `widgets` refuses such an id, and tsc refuses an id twice.
- Module Federation names the file of an expose after the id of its widget. A URL ends its path at a `#` or a `?`. So `sclang-rpc-cli lib` refuses an id with another character: with the id `a.k#b`, the page asks for `__federation_expose_a.k`, which does not exist.
- `component` is a function, not a bare `import()`. Node runs the file to read the configuration. There, a bare `import()` loads the component at once: Node fails on the `.tsx` file, and the command exits. The type also takes `() => import("./src/Widget.tsx")`, but the rules of rslint in this repository ask for `async` and `await`.
- `sclang-rpc-cli lib` calls each `component` in Node, under a hook of `module.registerHooks`. The hook records the path that the function imports, and answers a stub, so no component loads in Node. That path becomes the module of the expose of the widget. So a `component` imports one module, directly from `plugin.config.ts`.
- `definePlugin` returns the configuration as it is, with its types, like `defineConfig` of Rsbuild.
- The file runs only in Node, under `sclang-rpc-cli lib` and `sclang-rpc-cli sclang`. The paths are relative to the root of the plugin. The page alone does not read it.
- Node runs the file as it is, without jiti: through jiti, the hook does not see the `import()` of a `component`. So a relative import names its file with its extension, such as `./src/titles.ts`.
- tsc checks the widgets. It refuses a title that is not a string, an id twice, and a component whose module does not exist. In a widget of `defineWidget`, it also refuses a module that does not export a component. The plugin type-checks `plugin.config.ts`, as the plugins of sc-app do with `pluginTypeCheck()`.
- `sclang-rpc-cli lib` checks what it reads in Node, and names its problems with the path of the file. It refuses an id that is not valid, and an include path that is not a folder inside the plugin. Two include paths must not hold each other, also through a link or another case of a name: sclang then compiles their classes twice.
- It also refuses a widget without a title or a function `component`. A `component` that does not import one module of its own stops the build, and so does a plugin without widgets.
- The options of the bridge go in `bridge.config.json`, as "The page alone" describes.

### Fields and default props

The scope of `displays` declares the five arguments of `Server:scope` as its fields:

```ts
import { definePlugin, defineWidget } from "sclang-rpc-cli/plugin";

export default definePlugin({
  id: "displays",
  includePaths: ["sclang"],
  widgets: {
    scope: defineWidget({
      title: "Scope",
      fields: {
        numChannels: {
          type: "number",
          min: 1,
          max: 128,
          step: 1,
          optional: true,
        },
        index: { type: "number", min: 0, step: 1 },
        bufsize: { type: "number", min: 128, step: 1 },
        zoom: { type: "number" },
        rate: {
          type: "select",
          options: [
            { label: "Audio", value: "audio" },
            { label: "Control", value: "control" },
          ],
        },
      },
      defaultProps: {
        numChannels: null,
        index: 0,
        bufsize: 4096,
        zoom: 1,
        rate: "audio",
      },
      component: async () => await import("./src/Scope.tsx"),
    }),
  },
});
```

- `fields` names the props that the app lets the user edit, each with its type. The types are `text`, `number`, `select`, `radio` and `variable`, the closed set `FIELD_TYPES` of the contract. The inspector of the edit mode renders each type with a control of its own, as [The app](app.md#the-inspector) describes.
- A `number` field can have `min`, `max` and `step`. With `optional`, an empty input gives null.
- A `select` or `radio` field lists its `options`, each with a `label` and a `value`. A value is a string, a number or a boolean.
- A `variable` field gives the name of an environment variable of sclang, such as `freq` for `~freq`.
- `defaultProps` holds the props that the app gives the component, as JSON. A widget without props, such as the one of `template`, writes neither `fields` nor `defaultProps`.
- `defineWidget` returns the widget as it is. With it, tsc takes the type of the props from the component. It refuses a default prop of the wrong type, and a field whose name is no prop. It also refuses a field that cannot give the type of its prop. The props must be JSON. The props can be declared as an `interface`.
- A widget without `defineWidget` gets no check of its props. tsc then checks each field alone, and takes the default export of its module as any value.
- The app keeps the props `id` and `layout` for itself. `sclang-rpc-cli lib` refuses a field or a default prop with one of these names. It also refuses a field of an unknown type, and default props that are not JSON. tsc does not refuse an optional prop `id` of the component.

## The manifest

`mf-manifest.json` is the manifest that Module Federation writes for the remote. It holds the name of the remote, its remote entry, the JS and CSS files of each expose, and the shared modules. The data of the app is in `metaData.scApp`: the CLI adds it with the option `manifest.additionalData` of the plugin of Module Federation. `sclang-rpc-cli/plugin` holds its types:

```ts
interface PluginMetaData {
  sdkVersion: number;
  includePaths: string[];
  widgets: Record<string, ManifestWidget>;
}

interface ManifestWidget {
  title: string;
  fields: Record<string, WidgetField>;
  defaultProps: Record<string, Json>;
}
```

- `name` is the id of the plugin. `sdkVersion` is the version of the contract. `includePaths` names the copies of the folders of the sclang code, relative to the manifest.
- `widgets` keeps the ids and the order of `plugin.config.ts`. The expose of a widget is `./<id>`, such as `./knob`. The default export of its module is the component. In the layout of the app, the type of the widget is `<plugin id>/<id>`, such as `displays/scope`.
- `fields` and `defaultProps` are those of `plugin.config.ts`. A widget without them gets `{}` for both. The page refuses a manifest with a field of an unknown type, or with default props that are not JSON.
- The app reads the widgets from the manifest, and runs no code of the plugin until the panel shows one of them. Then the runtime of Module Federation loads that expose. The app renders its default export in its own React tree, as the next sections show.
- Module Federation reads the rest of the manifest. The build also writes `mf-stats.json`, which the app does not read.

## The library

`sclang-rpc-cli lib` builds the library in `dist/lib`, with the format `mf` of Rslib, the plugin of Module Federation and `pluginLibrary`. `sclang-rpc-cli lib --watch` builds it again at each change.

- The name of the remote is the id of the plugin. Its remote entry, such as `controls.<hash>.js`, is a classic script. It sets the global `__sc_app_plugin_<id>`, the container of the remote. The prefix keeps the container apart from the globals of the page: without it, the plugin `name` replaces `window.name`.
- The same name keys the scripts of the chunks of the remote in the page. Rslib takes the name of `package.json` for that key. With it, two plugins with one package name share the key of a lazy chunk, and one of them fails with `ChunkLoadError`.
- Each widget is the expose `./<id>`. Its module goes into a JS file of its own, and its CSS into a CSS file of its own, such as `__federation_expose_knob.<hash>.js`. Each name holds a hash of the content. When the page asks for an expose, the runtime loads its JS file and links its CSS file in the page. So the app needs no list of files.
- The remote entry holds the runtime of Module Federation: 124 KB in `controls`. Each plugin carries its own copy. The option `externalRuntime` of Module Federation takes the runtime of the page instead, and the library does not use it.
- `mf-manifest.json` names the remote entry, the files of each expose and the data of the app, as "The manifest" says. Next to it, the library holds a copy of each folder of `includePaths`.
- The library takes the shared modules from the page, and bundles every other dependency.
- The CLI sets the format `mf` and the options of Module Federation. It also turns on the minifier of Rsbuild with its defaults, which shortens the names in the code. Rslib keeps those names in a library, and some of them hold the path of the machine that built it, such as `_Users_<name>_`.
- `pluginLibrary` sets the prefix of the classes and the folder. It also sets `assetPrefix: "auto"`, so the runtime finds the files from the URL of the manifest. Its externals refuse the files of `ui-components`.
- The library has no entry of its own: Module Federation adds the remote entry. Otherwise Rslib adds `src/index.tsx`, the entry of the page alone, and the build stops on its import of the sheet of `ui-components`.
- `rslib.config.ts` holds the rest: what the components need, such as `pluginReact`, an alias or a loader. A library without `pluginReact` needs a global `React`, which the app does not give.
- `rslib.config.ts` sets no `lib`: `mergeRslibConfig` adds those libraries to the one of the CLI, in the same folder. So the CLI stops with an error that names `lib`.
- The CLI gives the library the target `web`. If `rslib.config.ts` sets another target, `pluginLibrary` stops with an error that names the fix.
- `rsbuild.config.ts` stays out of the library. So the library gets neither `SCLANG_RPC_URL` nor the folder `dist/frontend`.
- `sclang-rpc-cli lib` reads the `.env` files of production, as `sclang-rpc-cli build` does. So `import.meta.env.PUBLIC_*` has the same value in the library and in the page.
- A build that fails leaves `dist/lib` as it was. The app reads it through a link, and the old manifest keeps the files that it names.
- A build that succeeds removes from `dist/lib` each file that it did not emit, such as the old files of an expose. That covers the copies of the include paths too, also under `--watch`. The copy alone adds and replaces files, and with an old class sclang can compile a class twice.
- `sclang-rpc-cli lib` reads `plugin.config.ts` once. Under `sclang-rpc-cli lib --watch`, a change of that file, or of `rslib.config.ts`, needs a new start. A change of a component builds the library again.

The shared modules are `SHARED_MODULES` of the contract: `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime`, `sclang-rpc`, `sclang-rpc/react` and `ui-components`. The library declares each one in the `shared` of Module Federation, as a singleton with `import: false`, so it holds no copy of them. The runtime gives the library the copies of the page. The page holds one copy of each for two reasons:

- `sclang-rpc/react` holds the context of `SclangRpcProvider`. `useSclang` in a plugin finds the provider of the app only in the same copy. With a copy of its own, it throws `useSclang needs a SclangRpcProvider above the component`. A second copy of React also breaks the hooks.
- The page holds the one copy of `ui-components` and of its sheet. A second sheet in the page comes after the sheet of the app, and its tokens win. So a library imports only `ui-components`, never one of its files: `pluginLibrary` fails the build of a library that imports `ui-components/styles.css`, for example, from a component or from a CSS Module.

`src/plugins/shared.ts` gives the runtime the shared modules of the page. Its type names every shared module, so `tsc` refuses a missing one.

- A plugin gets the copies of the app, whatever versions it was built against. The version of the contract covers their API. So the library requires no version of them, with `requiredVersion: false`. The plugins of sc-app also link `sclang-rpc` and `ui-components` with `portal:`, which gives no range of versions.
- The page gives the runtime the version of each package. React and React DOM give their own, and `sclang-rpc` and `ui-components` export their `package.json`. Without a version, the runtime takes `0`, which is not a valid version. It then logs a warning for each shared module that a library loads.

## The plugins folder

At its start, the server of the app lists the folders of its plugins folder that hold a `mf-manifest.json`. It sorts them by name. It keeps the list in memory, and answers it at `GET /plugins/`. The page gets the URL of the list as `window.__SC_APP_PLUGINS_URL__`. [The app](app.md) gives the place of the folder. An entry holds two fields:

- `id`: the name of the folder, which is the id of the plugin.
- `url`: the URL of the folder on the server of the app, such as `http://127.0.0.1:57131/plugins/controls/`.

The app lists the folder at its start. So a new plugin needs a new start of the app, and a new build of a plugin needs only a reload of the window. The reload also starts sclang again, with the classes of the new build. sclang gets the include paths of the plugins of the list only.

- A copy of the `dist/lib` of a plugin in `plugins/<id>` of the app directory installs it. No command installs a plugin.
- Under `yarn tauri dev`, `appdir/plugins/<id>` is a link to the `dist/lib` of each plugin of `plugins/`. `yarn dev:tauri` makes the links, and builds each library once, then again at each change. It removes the link of a plugin that left `plugins/`.
- A new release app has no plugins. Copy the `dist/lib` of one to `~/Library/Application Support/com.nick.sc-app/plugins/<id>`. A copy that keeps the name `lib` fails: the folder must hold the id of the plugin.

Warning: a library is not a sandbox. A plugin runs in the page of the app, with the commands of Tauri that `capabilities/default.json` allows, and it can evaluate code in sclang. Put only trusted plugins in the plugins folder.

## Loading

```mermaid
sequenceDiagram
  participant Page as Page of the app
  participant Server as Server of the app
  Page->>Server: GET /plugins/, the list of the plugins
  Page->>Page: create the runtime of Module Federation, with the shared modules
  Page->>Server: mf-manifest.json of each plugin
  Page->>Page: check name, sdkVersion and widgets, then register the remote
  Page->>Server: loadRemote of the expose of a widget, when the panel first shows it
  Server-->>Page: mf-manifest.json and the remote entry, once for each plugin
  Server-->>Page: the JS and the CSS of the expose
  Page->>Page: render the component in the panel, with the props of its node, inside an error boundary
```

A plugin built for another version of the contract stops before its code runs, its sclang code included. A library of version 10 or older has a `manifest.json` and no `mf-manifest.json`, so the app does not list it, and shows no message. A plugin that does not load appears in the output panel and in the plugin panel, and the other plugins load anyway. A component that fails to load or to render shows its error in its place.

- `checkCatalog` and `checkManifest` in `src/plugins/manifest.ts` check the list and each manifest. `fetchCatalog` and `loadPlugins` in `src/plugins/load.ts` fetch the list and the manifests.
- `loadPlugins` creates one instance of the runtime, with the shared modules of `src/plugins/shared.ts`. It registers each plugin that passes the checks with `registerRemotes`, with the URL of its manifest.
- The `component` of each widget calls `loadRemote("<plugin id>/<widget id>")`, and refuses a module whose default export is no component.
- The runtime reads the manifest again at the first load of an expose of the plugin, for the URL of its remote entry. So the page reads each manifest twice.

The sclang code of the plugins reaches sclang before the page loads them. When the page starts sclang, the app gives it the include paths of each manifest, as [the app](app.md) describes. A manifest whose include paths the app refuses appears in the output panel and in the plugin panel, with the plugins that did not load.

`LayoutView` in `src/layout/LayoutView.tsx` renders each node of the layout of the panel, as [the app](app.md) describes. A widget gets the props of its node, without `id` and `layout`. In the default layout, those are a copy of its default props. Each node of a widget has its own instance of the component. React mounts and unmounts the component with its node. The StrictMode of the app applies to it: in development, React mounts it, unmounts it, and mounts it again. In the edit mode of the panel, the component stays live inside an `inert` element, so it takes no input. A switch between the run mode and the edit mode mounts it again.

## Isolation in the page of the app

A widget renders in the React tree of the app, without a Shadow DOM or an iframe. The app and `sclang-rpc-cli` do the mechanical part of the isolation. The rest are rules for the author of a plugin, which nothing checks:

- Errors: the app wraps each widget in an error boundary. An error of its load or of its render shows in its place, and the rest of the page keeps running. After a change of its props, the widget renders again.
- Element: the component renders inside the element of its node. Its `data-widget` holds the type of the widget, such as `displays/scope`, and its `data-node` holds the id of the node. Rule: the components use refs, and never look for elements in `document`. In the app, `#root` is the root of the app.
- Ids: in one React tree, each `useId` gives an id of its own. Rule: the components take their ids from `useId`, never as literal text.
- Classes: the build puts the id of the plugin in the classes of the CSS Modules, such as `controls__control-wFznOB`. css-loader hashes only the path of the file and the name of the class. Without the id, two plugins built apart give `.root` of `src/app.module.css` the same class.
- Global CSS: rule: only `src/index.tsx`, the entry of the page alone, imports it. The app never loads that module. The CSS of the components goes in CSS Modules. The sheet of `ui-components` is global CSS too: the page alone imports it in `src/index.tsx`, and the app has its own copy.
- Names in sclang: the sclang code of all the plugins runs in one interpreter, so two plugins that use `~freq` take each other's value. Two classes with one name stop the compile of the class library. Rule: a plugin names its objects in sclang after its id. The same rule holds for its classes, the namespace of its API methods, the addresses of its OSC messages and its SynthDefs. The widgets of `controls` read and write the ~variables that the user names in their fields. No plugin names an environment variable of its own.

Three things stay shared, on purpose:

- The theme: `color`, `font-family` and the CSS variables of the app reach the components by inheritance. The tokens of `ui-components` give the CSS Modules of a plugin the colors of the light and the dark variant. Examples are `--foreground`, `--muted-foreground`, `--input` and `--border`. The app and the page alone follow the color scheme of the system.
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
- `call` calls a method that a plugin adds to the API registry, such as `displays.scope`, and resolves with its JSON. It refuses the namespace `rpc` with -32600, so that the checks of `request` hold.
- `onOsc` adds a listener of the OSC messages of an address, such as `/displays/scope`. It follows the connection like `on`.

A component reaches the service with `useSclang()` of `sclang-rpc/react`, and `useSclangReady()` follows `onReady`.

Alone in a browser, the `App.tsx` of the plugin makes the connection of its page, and gives a service over it to the provider:

```tsx
const connection = connectSclang({ url: SCLANG_RPC_URL });
const service = createSclangService(connection);

export default function App() {
  return (
    <SclangRpcProvider service={service}>
      {/* the components */}
    </SclangRpcProvider>
  );
}
```

- `SCLANG_RPC_URL` is the URL of the bridge. `pluginBridge` defines it with `source.define`, from the `wsPort` of `bridge.config.json`, and runs its bridge on that port. So the page and the bridge use one port.
- `App.tsx` makes the connection once, at the load of its module. A second connection takes the bridge from the first.
- `connection.onStatus` gives the status of the connection, for the status line of the page.
- The same rules of sclang then apply in both places.

## The page alone

`sclang-rpc-cli dev` and `sclang-rpc-cli build` give the page of the plugin alone, with its `rsbuild.config.ts`:

- `sclang-rpc-cli dev` serves the page on the dev server, with hot updates. `pluginBridge` starts the Node bridge once the dev server listens, and closes it with the server.
- A change of `rsbuild.config.ts`, of a file that it imports, or of `bridge.config.json` restarts the dev server and its bridge. If the restart fails, such as on a `bridge.config.json` that is not valid, the dev server stays closed. Rsbuild prints the error, and the next change of the file starts the server again.
- `sclang-rpc-cli build` builds the page into `dist/frontend`, which `output.distPath` names. Rsbuild empties the folder of a build first, so the page and the library need a folder each.
- `rsbuild preview` serves `dist/frontend` on the port of the dev server, without a bridge. `yarn workspace sclang-rpc-bridge dev` runs the bridge alone next to it.
- No dev server starts sclang. `sclang-rpc-cli sclang` starts it in the terminal, with the include paths of `plugin.config.ts`, on the port of `bridge.config.json`. Its README describes the command.

`bridge.config.json`, at the root of the plugin, holds the options of the bridge of the page alone:

```json
{ "sclang": "127.0.0.1:57120", "wsPort": 57131 }
```

- `sclang` is the UDP address of sclang, and `wsPort` the port of the WebSocket on 127.0.0.1. A missing key takes its default, the value above. A plugin without the file gets both defaults.
- An unknown key, or a value that is not valid, stops `dev` and `build` with the path of the file.
- The page alone gets `SCLANG_RPC_URL`, the URL of the bridge at `wsPort`, through `source.define`. So `build` reads the file too.
- Only the dev server starts the bridge. `sclang-rpc-cli build` starts none.
- If the app runs, its bridge holds 57131, and `sclang-rpc-cli dev` stops with `EADDRINUSE`.

## Write a plugin

A new plugin starts as a copy of `plugins/template`, the smallest plugin that `sclang-rpc-cli` builds and the app loads. `plugins/controls` and `plugins/displays` are the models of widgets with tests, and `plugins/displays` is the model of a plugin with sclang code. Each plugin lives outside the workspaces of sc-app, like a plugin of another repository.

1. Copy the template without its installs and builds: `rsync -a --exclude node_modules --exclude dist --exclude .yarn plugins/template/ plugins/<id>/`.
2. In the copy, change the `id` of `plugin.config.ts`, the `name` and the `description` of `package.json`, and the title of `index.html`. The name of the folder must be the id, or the app refuses the plugin.
3. Replace the widget `widget`, `src/Widget.tsx` and its place in `src/App.tsx` with the widgets of the plugin. Declare the fields and the default props of a widget with `defineWidget`, as `displays` does.
4. Run `yarn plugins:install`. The root takes as a plugin each folder of `plugins/` with a `plugin.config.ts`. So `yarn build`, `yarn check`, `yarn test` and `yarn tauri dev` take the new plugin with no change at the root.
5. For sclang code, add `includePaths` and its folder, as `displays` does. For tests, take `rstest.config.ts`, the scripts `test` and `test:sclang`, the devDependencies of Rstest, `test/harness.ts` and `test/fixtures` from `displays`. Then rename the class of the fixture after the id, in its file and in `harness.ts`.

The files of a plugin, as `displays` holds them:

- `package.json` links `sclang-rpc` and `ui-components` as dependencies, and `sclang-rpc-cli` as a devDependency, from `packages/` with `portal:`. Its `resolutions` send the dependencies of `sclang-rpc-cli` on `sclang-rpc-bridge` and `sclang-rpc` to portals too. Its own `yarn.lock` makes it a project of its own, and its `.yarnrc.yml` keeps the rule of the repository: only versions at least 7 days old.
- Its other devDependencies are `@rsbuild/core`, `@rslib/core`, `@rsbuild/plugin-react`, `@rsbuild/plugin-type-check` and TypeScript. A plugin with tests also takes `@rstest/core` and `@rstest/adapter-rsbuild`. The tests of the widgets of `controls` and `displays` also take happy-dom and `@testing-library/react`, with its peer `@testing-library/dom`.
- Its `tsconfig.json` refers to `tsconfig.app.json` for `src/`, `plugin.config.ts` and the tests of its components. It refers to `tsconfig.node.json` for the other configuration files and the other tests. `plugin.config.ts` goes with the components, because it imports them. Both extend `tsconfig.base.json` at the root of sc-app, with the strict options of the compiler. A plugin of another repository copies that file.
- Its scripts `dev`, `build` and `lib` are `sclang-rpc-cli dev`, `build` and `lib`. `build` builds only the page alone, and `lib` only the library. `lib` passes `--watch` to `sclang-rpc-cli lib`. Its script `sclang` is `sclang-rpc-cli sclang`. Its scripts `test` and `test:sclang` are `rstest run` with the project `unit` or `sclang`. The template has no tests, so it has neither script.
- `plugin.config.ts` describes the plugin, as above.
- `rsbuild.config.ts` holds `pluginReact()` and `pluginTypeCheck()`. A type error then fails `sclang-rpc-cli build`. The configuration also sets the template `index.html`, the port of the dev server and the folder `dist/frontend`.
- With `resolve.symlinks: false` in `rsbuild.config.ts`, the imports of the linked packages come from the `node_modules` of the plugin. So the page alone has one copy of React.
- `rslib.config.ts` holds `pluginReact()`, `pluginTypeCheck()` and the tsconfig of the components. A type error, in a component or in `plugin.config.ts`, then fails `sclang-rpc-cli lib`.
- `rstest.config.ts` holds two projects of Rstest. `unit` runs the tests of `src/` in happy-dom. `sclang` runs the tests of `test/`. Both extend `rsbuild.config.ts` with `withRsbuildConfig()`, so the tests of the components and `sclang-rpc/react` share one copy of React. The tests get no `SCLANG_RPC_URL`, because the CLI adds `pluginBridge` only to `dev` and `build`.
- `bridge.config.json` holds the options of the bridge, as above.
- `src/index.tsx` runs the plugin alone. It imports the sheet and the fonts of `ui-components`, then its own global CSS, and renders `App` on `#root`. Only `index.html` loads this module.
- `src/App.tsx` is the page of the plugin alone. It makes the connection of the page, as above. It shows the widgets of the plugin, and a `StatusBar` with the text and the light of the status of sclang. Each plugin holds its own copy.
- `src/env.d.ts` holds one line, `/// <reference types="sclang-rpc-cli/client" />`. It gives the types of Rsbuild, such as those of the CSS Modules, and `SCLANG_RPC_URL`.
- `sclang/` holds the sclang side, and `plugin.config.ts` names it in `includePaths`. The script `sclang` starts sclang with this include path, on the UDP port of `bridge.config.json`, for the page alone.
- `test/` holds the tests of the sclang side with the real sclang and scsynth, which `yarn test:sclang` runs. Their helper module, `test/harness.ts`, uses only `sclang-rpc/node`, as a plugin of another repository can. `controls` and `displays` each hold a copy of it.
- With `SC_APP_TEST_SERVER_PORT`, the class of `test/fixtures` makes `Server.default` a server on that port, before anything boots it. That class is `ControlsTestServer` in `controls`, and `DisplaysTestServer` in `displays`. It is a subclass of `Server` whose `boot` sets the busses of the inputs and the outputs to 0. sclang runs `startup.scd` after the class, and that file can set the busses of `s`. So the server boots with no inputs and no outputs: the tests make no sound, and keep port 57110 free.

## The plugin controls

`controls` has three widgets: `knob`, `fader` and `rocker-switch`. Each one binds a control to a ~variable of sclang, whose name the user writes in its field `variable`. The control behaves like a slider of an `EnvirGui`, the window of JITLib for an environment.

`useVariable` of `src/variable.ts` binds the control:

- When sclang answers, the widget asks `roots`, and keeps the handle of `currentEnvironment`.
- It subscribes to `{ env: name }`, such as `{ env: "cutoff" }`, with `dt: 0.1` and no selector, as a `JITGui` follows its object. A `SkipJack` in sclang resolves the variable every 0.1 s, and compares it with `==`. The answer of `subscribe` and each `changed` hold the new value.
- A variable that nothing declares is nil, and the subscription stays. When code declares the variable later, a `changed` arrives, and the control takes the new value. So a layout that comes back before the code runs binds its widgets later.
- The widget chooses by the class of the value. A number enables the control. A move writes `currentEnvironment.put(\name, value)` with `perform`, through the handle of the environment, as an `EnvirGui` writes.
- A `Bus` opens a second subscription to `{ env: name }`, with `selector: "getSynchronous"`. A move writes `~name.set(value)` with `perform`. So `~freq.set(220)` from sclang moves the control. When a number replaces the Bus, the widget ends the second subscription, and takes the number.
- `subscribe` with `getSynchronous` fails for an audio bus, and for a Bus whose server does not run. The note then shows the error, and the control takes no input. The next Bus in the variable starts a new subscription. Nothing tries again on a timer, as in a `JITGui`.
- nil disables the control, and its note says `~cutoff is nil`. Any other class disables it too, and its note names the class, such as `~cutoff holds a Function`.
- Each move shows its value at once. The write goes to sclang at most once per frame. The error of a request shows in the note.
- An empty name subscribes to nothing, and the note says `no variable`. Before sclang answers, the note says `waiting for sclang`.
- When the name changes, and when the widget unmounts, the widget ends both subscriptions. Each `hello` ends them in sclang, with the handles. When sclang answers again, the widget starts again from `roots`. Until the new subscription answers, the control shows no value: the value from before can be stale.
- The widget releases no handle, as the list of the variables of [the inspector](app.md#the-inspector) does. If another part of the page releases the handle of the environment, a `put` answers -32002. The widget then asks `roots` again, and writes once more through the new handle.
- If `getSynchronous` raises an error, such as on a freed bus or after the server quits, the error goes to the post window. The subscription stops until Cmd+., and the control keeps its last value.
- Like a `JITGui`, the control takes every new value, also during a drag. The value of a check can be older than the position of the drag. So at a check, about every 0.1 s, the control can go back one step.
- Known limit: code from the stdin of sclang or from SC IDE can call `Environment.push`. The subscription then reads the new environment, but the handle of the widget still names the old one. So the widget writes the old environment until the page connects again.
- Known limit: JSON has no infinity. A move to -inf, such as the bottom of the spec `\db`, sends `{ "float": null }`. sclang then answers `Message 'asFloat' not understood`, the variable keeps its value, and the note shows the error. The `ObjectRef` of inf or -inf has no `value`. So a control on a variable that holds one takes no input, and its note says that the variable holds a Float.

The range of the knob and the fader:

- The control runs from 0 to 1. `map` and `unmap` of `src/spec.ts` turn a position into a value and back, as `ControlSpec:map` and `ControlSpec:unmap` do. `unmap` clips the value to the range, not the position, as sclang does.
- `src/spec.ts` maps the six warps of `Warp.warps` and the curve of a `CurveWarp`. Each one follows its Warp class in `Spec.sc`. The six names are `lin`, `exp`, `sin`, `cos`, `amp` and `db`. A `step` above 0 rounds the value to a multiple of the step, as `ControlSpec:constrain` does.
- The fields `minval`, `maxval`, `step`, `warp` and `units` keep the names of `ControlSpec`. If `minval` and `maxval` both hold a number, the range is explicit: they give it, with the field `warp`.
- Otherwise the range is the spec of sclang, which `lookupSpec` of `src/spec-lookup.ts` reads in the order of `EnvirGui:getSpec`. First it asks `Spec.specs.at(\name)`, with `perform` of `specs` on the class `Spec`, then `perform` of `at`. If that gives nil, it asks `Spec.guess(\name, value)`. So `~freq` gets 20 to 20000 Hz, exponential, and `~cutoff = 800` gets the guess, 40 to 16000, exponential.
- An `inspect` of the spec reads `minval`, `maxval`, `warp`, `step` and `units`. A Float that is inf, -inf or nan has no `value` in its `ObjectRef`, so the lookup reads it from its `string`: the spec `\db` starts at -inf. The slot `warp` gives the class of the warp. For a `CurveWarp`, a second `inspect` reads its `curve`.
- The page looks up each name once, at the first number of the variable: a number, or the value of its Bus. A cache of `src/spec-lookup.ts` keeps the spec by name, as an `EnvirGui` keeps the spec that it guessed. So the controls of one name share one spec, and the range does not move with the value. A widget that mounts again, such as at each switch between Run and Edit, gets the same spec.
- A recompile makes `Spec.specs` again. So when sclang stops answering, the cache forgets every spec, and each control forgets the spec that it found. Each control then looks its spec up again, at the first number that the new subscription gives. So the controls of one name share one spec after a new connection too. A failed lookup leaves the cache too: its note shows the error, and a new value or a new connection tries again. Until the lookup answers, the control takes no input.
- An explicit `step` or `units` field wins over the one of the spec. An empty field takes the one of the spec. The field `warp` counts only with an explicit range.
- A warp class that `src/spec.ts` does not map, such as a subclass of a user, disables the control. The note names the class. The control makes no guess at a mapping.
- The lookup releases no handle. The widgets of one name share the handle of `Spec.specs` and of each spec in it. Each `Spec.guess` makes a new spec, with a few handles, once for each name and each connection.
- The readout shows the value of the variable, as the number box of an `EZSlider` does. It rounds the value to 0.001, as that box does, and adds the units. A value outside the range puts the control at an end of its travel, and the readout still shows the value.
- A spec from `Spec.specs` gives its units, such as `Hz` for `\freq`. A spec from `Spec.guess` gives no units: its units `\guess` mark the guess. An `EnvirGui` shows no units at all, because its `EZSlider` has no field for them.
- The label of a control is the field `label`. If that field is empty, the label is the name of the variable.

The three widgets:

- `knob`, in `src/Knob.tsx`, is a `Knob`.
- `fader`, in `src/Fader.tsx`, is a `Fader`. Its field `orientation` makes it horizontal or vertical.
- `rocker-switch`, in `src/RockerSwitch.tsx`, is a `RockerSwitch`, with the fields `variable` and `label` only. It is on while the value is above 0. A flip writes 1 or 0.

The page alone shows three widgets. A fader follows `~freq` from 20 to 20000 Hz, on an exponential scale. A knob follows `~pan` from -1 to 1, and a rocker switch follows `~gate`. The last region of the first text of the editor puts three control busses in these variables, as [the app](app.md) describes.

## The plugin displays

The scope of `displays` is the window of `s.scope`, a `Stethoscope`. Its sclang side is the class `DisplaysScope`, and the methods `displays.scope` and `displays.unscope` of `sclang/apis/displays.rpc.scd`:

- `displays.scope` is `Server:scope`, with its parameters and defaults. With the id of a scope, it changes that scope like the controls of the window. Its answer holds the values that sclang kept: `scope`, `numChannels`, `index`, `bufsize`, `cycle` and `rate`. A remote server gets the error of `Stethoscope.new`.
- A synth at the tail of the root node records one page of `cycle` frames into a Buffer at each trigger. Its SynthDef takes its name from the number of the Buffer, as a `BusScopeSynth` does from its `ScopeBuffer`. So the scopes use few of the SynthDefs that scsynth can hold. sclang reads the page with `/b_getn`, in parts of at most 1633 samples, and sends each part as the OSC message `/displays/scope`: the id of the scope, the number of the page, the channels, the frames, the offset of the first sample, then the samples. The next trigger comes after the last part, and at least 50 ms after the trigger before, the `updateInterval` of a `ScopeView`. So a page never mixes two moments. If the reply or a part never comes, the next trigger comes 1 s after the end of the page.
- The only way that SuperCollider gives, the shared memory where `ScopeOut2` writes, is open to the Qt `ScopeView` alone. So the pages take this way.
- `DisplaysScope.all` holds the scopes that run. `displays.unscope` closes one. When the widget unmounts, it calls `displays.unscope`. In the app, a reload of the window starts sclang again, so no scope of the page before stays. In the page alone, `hello` closes no scope: after a reload of that page, the scopes of the page before run until sclang stops.
- After a boot and after Cmd+., a scope runs again through `ServerTree`, as a `Stethoscope` does.
- No plugin boots the server. In the app, the last region of the first text of the editor boots it.

`displays.scope` differs from `Server:scope` and its window in three ways:

- Each call without the id of a scope makes a new scope, so that each widget has its own. `Server:scope` keeps one window for each server, and changes that window at the next call.
- From the start of a scope, the index and the number of channels stay inside the ranges of the boxes of the window. The index goes from 0 to the number of busses of its rate, and the channels go from 1 to 128. `Stethoscope.new` and `setProperties` keep the values that they get.
- `cycle` is a whole number of frames, and a new `bufsize` brings it back into the new range. `setProperties` changes `cycle` only with a `zoom`.

The widget of the scope, `src/Scope.tsx`:

- When sclang answers, it calls `displays.scope`. When it unmounts, it calls `displays.unscope`. A sclang without the include path of `displays` answers -32601, and an alert shows that error.
- `src/scope-api.ts` checks the answer, and joins the parts of `onOsc("/displays/scope")` into whole pages.
- Its props `numChannels`, `index`, `bufsize`, `zoom` and `rate` are optional, and go to the first call. They are its fields too. Its default props are the defaults of `DisplaysScope`, which are those of `Server:scope`. `numChannels` is null, and the widget sends no value for it. So `Server:scope` chooses the channels, and the widget shows the output busses, as `s.scope` does.
- Its prop `yZoom` sets the start of the levels, like the `yZoom` of a `Stethoscope`. It has no field, because the widget reads it only once, at its start.
- It has the controls of the window: toggle groups for the rate and the style, and a `ParameterField` for the index and one for the channels. The canvas sits in a `ZoomFrame`. Its bar of time is the cycle, from the whole buffer to 64 frames. Its bar of the levels is the yZoom, from 0.125 to 16. The rate, the fields and the bar of time call `displays.scope` with the id of the scope. The rate and the fields show the values of its answer, and the bar of time the zoom that the gesture asked for. The bars show no number, and the README of `ui-components` describes their gestures.
- A field sends its value at the end of each gesture: Enter, leaving the field, a step of the arrow keys or the end of a scrub, like the action of a `NumberBox`. A field that holds no number goes back to its value. The bar of time sends the `zoom` of `Server:scope` at most once per animation frame. sclang rounds the cycle to a whole number of frames.
- The style and the yZoom change only the canvas, as in the window. X/Y with one channel shows the warning of `Stethoscope` in an alert under the canvas.
- The canvas draws the last whole page at each animation frame, yellow for audio and mint for control, on black. Each column of pixels draws a line from the lowest to the highest sample in it.
- The widget does not have the keyboard shortcuts of the window. For example, `i` and `o` select the input and output busses, and `j` and `l` change the index.
