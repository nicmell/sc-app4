# sclang-rpc-bridge

sclang-rpc-bridge holds the tools of a plugin of sc-app: the contract between the app and a plugin, the Rsbuild plugin of the page of a plugin alone, and the CLI. The CLI builds the page of a plugin with its server, and its library for the app. It also runs a bridge between one WebSocket client and the UDP port of sclang, next to the Rsbuild dev server of the plugin. [docs/bridge.md](../../docs/bridge.md) holds the contract of the bridge, with a warning about its security, and [docs/plugins.md](../../docs/plugins.md) holds the contract of a plugin.

The package holds:

- `src/cli.ts`: the command `sclang-rpc-bridge`, the `bin` of the package.
- `src/command.ts`: the arguments of the CLI, and its usage.
- `src/dev.ts`: the command `dev`, with `startDevServer` and its restart.
- `src/build.ts`: the command `build`, with `createRsbuild`: the page alone, and the bundle of its server.
- `src/library.ts`: the command `lib`, with `createRslib`.
- `src/sclang.ts`: the command `sclang`.
- `src/bridge.ts`: the bridge, as the function `startBridge`.
- `src/config.ts`: the checks of `plugin.config.ts`, and its two loaders. `loadPlugin` serves `build` and `lib`. `readSettings` serves `bridge`, `sclang` and the bridge of `dev`, and gives the defaults without the file.
- `src/settings.ts`: the configuration of the bridge, its defaults and its checks, with no Node imports.
- `src/page.ts`: `loadPageConfig`, which loads the `rsbuild.config.ts` of the plugin, and `createPluginRsbuild`, the Rsbuild of its page, for `dev` and `build`.
- `src/definition.ts`: the module `./plugin` that `lib` generates from `plugin.config.ts`.
- `src/plugin.ts`: the contract between the app and a plugin, and `definePlugin`, as `sclang-rpc-bridge/plugin`. It has no Node imports, because the page of the app bundles it.
- `src/rsbuild.ts`: the Rsbuild plugin of the page of a plugin alone, as `sclang-rpc-bridge/rsbuild`.
- `client.d.ts`: the types of the page of a plugin, such as `SCLANG_RPC_URL`, as `sclang-rpc-bridge/client`.
- `test/`: the unit tests, with a fake sclang in UDP.

Rslib builds the package in `dist`, where the `bin` is. Before the commands, run `npm run build` in this folder, or `npm run build:packages` at the root of sc-app.

## Commands

Run them in the folder of a plugin, such as `plugins/example`. `dev`, `build` and `lib` need the `rsbuild.config.ts` of the plugin.

- `sclang-rpc-bridge dev`: starts the Rsbuild dev server of the plugin, with its own `rsbuild.config.ts`, and the bridge before it. When `plugin.config.ts` or `rsbuild.config.ts` changes, it restarts both. With `--frontend-only`, the bridge stays off, for example while the app runs with its own bridge on the same port.
- `sclang-rpc-bridge build`: builds the page of the plugin with its own `rsbuild.config.ts`, into `dist/frontend`. It also builds its server, into `dist/server/index.mjs`: one bundle of the bridge, which serves the page on the port of the bridge. `node dist/server/index.mjs` starts it. With `--frontend-only`, it builds only the page.
- `sclang-rpc-bridge lib`: builds the library of the plugin for the app, in `dist/lib`, with parts of its `rsbuild.config.ts`: one ES module, `index.js`, and its `manifest.json`. [docs/plugins.md](../../docs/plugins.md) describes the library, and how to install it.
  - The build empties `dist/lib` first.
  - With `--watch`, it builds again at each change of a file of the plugin, until SIGINT or SIGTERM. A watch build does not empty `dist/lib`: it writes `index.js` and `manifest.json` over the old ones. A change of `plugin.config.ts`, `rsbuild.config.ts` or a `.env` file needs a new start.
- `sclang-rpc-bridge bridge`: runs the bridge alone, with the channel of the language server, unless `bridge.lsp.enabled` is false.
- `sclang-rpc-bridge sclang`: starts `sclang -i rpc` on the UDP port of the configuration, with `SCLANG_RPC_PORT` set to that port. `SCLANG` overrides the path of sclang. When its stdin closes, sclang exits.
  - When the channel of the language server is on, it sets `SCLANG_LSP_PORT` to the port of the channel, so the first `lsp.start` dials it. Otherwise it removes the variable.

## Configuration

The configuration is `bridge` in the `plugin.config.ts` at the root of the plugin:

```ts
export default definePlugin({
  // ...
  bridge: { sclang: "127.0.0.1:57120", wsPort: 57131, lsp: { enabled: true, port: 57132 } },
});
```

- `sclang` is the UDP address of sclang.
- `wsPort` is the port of the WebSocket, on 127.0.0.1.
- `lsp` is the channel of the language server, at `/lsp`. `port` is the TCP port of 127.0.0.1 where sclang dials it, and it must differ from `wsPort`. [docs/bridge.md](../../docs/bridge.md) describes the channel.
- A missing value takes the default above, and so does a plugin without `plugin.config.ts`.
- The commands load `plugin.config.ts` with `loadConfig` of Rsbuild. `dev` reads it again at each start of the dev server.
- The `rsbuild.config.ts` of the plugin passes the same file to `pluginSclangRpc`, which gives its page the URL of the bridge. So the page and the bridge use one port.

## Package scripts

- `npm test`: runs the unit tests.
- `npm run check`: type-checks the package.
- `npm run build`: builds the package with Rslib.
