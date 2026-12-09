# sclang-rpc-bridge

sclang-rpc-bridge holds the tools of a plugin of sc-app, in two parts. The bridge connects one WebSocket client to the UDP port of sclang. The Rstack plugins build the page of a plugin alone and its library for the app. The package also holds the contract between the app and a plugin. [docs/bridge.md](../../docs/bridge.md) holds the contract of the bridge, with a warning about its security. [docs/plugins.md](../../docs/plugins.md) holds the contract of a plugin.

The package holds:

- `src/bridge/bridge.ts`: the bridge, as the function `startBridge`, which the export `.` gives.
- `src/bridge/settings.ts`: the settings of the bridge, their defaults and their checks.
- `src/bridge/log.ts`: `logBridge`, the lines that the bridge writes to the terminal.
- `src/bridge/server.ts`: the bridge alone, which the script `dev` runs.
- `src/rstack/bridge.ts`: `pluginBridge`, the Rsbuild plugin of the page of a plugin alone.
- `src/rstack/library.ts`: `pluginLibrary`, the Rsbuild plugin of the library of a plugin.
- `src/rstack/config.ts`: the checks of `plugin.config.ts`, and its loader.
- `src/rstack/definition.ts`: the module `./plugin` that `pluginLibrary` generates from `plugin.config.ts`.
- `src/rstack/index.ts`: both plugins, as `sclang-rpc-bridge/rstack`.
- `src/plugin.ts`: the contract between the app and a plugin, and `definePlugin`, as `sclang-rpc-bridge/plugin`. It has no Node imports, because the page of the app bundles it.
- `client.d.ts`: the types of the page of a plugin, such as `SCLANG_RPC_URL`, as `sclang-rpc-bridge/client`.
- `test/bridge/` and `test/rstack/`: the unit tests, with a fake sclang in UDP.

Rslib builds the package in `dist`. A plugin loads `sclang-rpc-bridge/rstack` from there. So run `yarn build` in this folder before the commands of a plugin, or `yarn build:packages` at the root of sc-app.

## The Rstack plugins

A plugin runs the Rstack CLI, `rs`, from the package `rstack`. Its `rstack.config.ts` holds both plugins, as in `plugins/example`:

```ts
define.app({
  plugins: [
    pluginReact(),
    pluginTypeCheck(),
    pluginBridge({ sclang: "127.0.0.1:57120", wsPort: 57131 }),
  ],
  output: { distPath: { root: "dist/frontend" } },
});

define.lib({
  output: { target: "web" },
  plugins: [pluginReact(), pluginLibrary()],
});
```

`pluginBridge(options)`, the plugin `sclang-rpc-bridge:bridge`, goes in `define.app()`, for `rs dev` and `rs build`:

- `sclang` is the UDP address of sclang. `wsPort` is the port of the WebSocket, on 127.0.0.1.
- A missing option takes the default above. An option that is not valid stops the load of `rstack.config.ts`.
- The plugin defines `SCLANG_RPC_URL`, the URL of the bridge, for the page. So the page and the bridge use one port.
- `rs dev` starts the bridge once the dev server listens, and closes it with the server. A change of `rstack.config.ts` restarts both. A start that fails leaves no bridge behind.
- Only the dev server loads the bridge. `rs build` builds the page alone, and `rs preview` serves it, both without a bridge.
- If another process holds `wsPort`, such as the bridge of the app, `rs dev` stops with `EADDRINUSE`.

`pluginLibrary()`, the plugin `sclang-rpc-bridge:lib`, goes in `define.lib()`, for `rs lib`:

- It reads the `plugin.config.ts` of the root, and generates the entry of the library from it.
- It builds one ES module, `index.js`, and its `manifest.json`, in `dist/lib`. Next to them, it copies each folder of `includePaths`, the sclang code of the plugin. [docs/plugins.md](../../docs/plugins.md) describes the library, and how to install it.
- The library needs `output: { target: "web" }` in `define.lib()`. Without it, the plugin stops with an error that names the fix.
- The library takes the shared modules from the page of the app. An import of a file of `ui-components`, such as `ui-components/styles.css`, fails the build: [docs/plugins.md](../../docs/plugins.md) gives the reason.
- A build removes the other files of `dist/lib`. The app reads `index.js`, `manifest.json` and the copies of the include paths through a link, so they stay until the build writes over them. After each build, also under `--watch`, it removes from the copies what left the plugin.
- `rs lib --watch` builds again at each change of a file of the plugin. A change of `plugin.config.ts` needs a new start.

`pluginBridge` throws in `define.lib()`, and `pluginLibrary` throws in `define.app()`.

## The bridge alone

`yarn dev` runs the bridge alone, from the TypeScript sources. It starts the bridge again at each change of a source file:

```sh
yarn dev --sclang 127.0.0.1:57120 --ws-port 57131
```

- Both flags are optional, with the defaults above.
- A flag that is not valid gives the usage, and `server.ts` exits with 2.
- An error, such as a port in use, gives one line, and `server.ts` exits with 1.
- Under `yarn dev`, `node --watch` keeps running after such an exit. It runs `server.ts` again at the next change of a source file.
- SIGINT and SIGTERM close the bridge.

## Package scripts

- `yarn dev`: the bridge alone, as above.
- `yarn build`: builds the package with Rslib.
- `yarn test`: runs the unit tests.
- `yarn check`: type-checks the package.
