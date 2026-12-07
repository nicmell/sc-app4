# sclang-rpc-bridge

sclang-rpc-bridge holds the tools of a plugin of sc-app: the contract between the app and a plugin, the Rsbuild plugin of the page of a plugin alone, and the CLI. The CLI builds the page of a plugin with its server, and its library for the app. It also runs a bridge between one WebSocket client and sclang, next to the Rsbuild dev server of the plugin. When a page connects, the bridge starts sclang. [docs/bridge.md](../../docs/bridge.md) holds the contract of the bridge, with a warning about its security, and [docs/plugins.md](../../docs/plugins.md) holds the contract of a plugin.

The package holds:

- `src/cli.ts`: the command `sclang-rpc-bridge`, the `bin` of the package.
- `src/command.ts`: the arguments of the CLI, and its usage.
- `src/dev.ts`: the command `dev`, with `startDevServer` and its restart.
- `src/build.ts`: the command `build`, with `createRsbuild`: the page alone, and the bundle of its server.
- `src/library.ts`: the command `lib`, with `createRslib`.
- `src/sclang.ts`: `SCLANG`, the path of the sclang that the bridge starts.
- `src/bridge.ts`: the bridge, as the function `startBridge`, over the addon of `crates/bridge-node`.
- `src/native.ts`: the path and the types of the addon, which `loadAddon` loads at the first start of a bridge.
- `scripts/native.mjs`: builds the addon with cargo, and puts it in `native/sclang-bridge.node`, which git ignores.
- `src/config.ts`: the checks of `plugin.config.ts`, and its two loaders. `loadPlugin` serves `build` and `lib`. `readSettings` serves the bridge of `dev`, and gives the defaults without the file.
- `src/settings.ts`: the configuration of the bridge, its defaults and its checks, with no Node imports.
- `src/page.ts`: `loadPageConfig`, which loads the `rsbuild.config.ts` of the plugin, and `createPluginRsbuild`, the Rsbuild of its page, for `dev` and `build`.
- `src/definition.ts`: the module `./plugin` that `lib` generates from `plugin.config.ts`.
- `src/plugin.ts`: the contract between the app and a plugin, and `definePlugin`, as `sclang-rpc-bridge/plugin`. It has no Node imports, because the page of the app bundles it.
- `src/rsbuild.ts`: the Rsbuild plugin of the page of a plugin alone, as `sclang-rpc-bridge/rsbuild`.
- `client.d.ts`: the types of the page of a plugin, such as `SCLANG_RPC_URL`, as `sclang-rpc-bridge/client`.
- `test/`: the unit tests, with a fake sclang in UDP.

Rslib builds the package in `dist`, where the `bin` is. Before the commands, run `npm run build:native` and `npm run build` in this folder, or `npm run build:packages` at the root of sc-app. The addon needs the Rust toolchain.

## Commands

Run them in the folder of a plugin, such as `plugins/example`. `dev`, `build` and `lib` need the `rsbuild.config.ts` of the plugin.

- `sclang-rpc-bridge dev`: starts the Rsbuild dev server of the plugin, with its own `rsbuild.config.ts`, and the bridge before it. When `plugin.config.ts` or `rsbuild.config.ts` changes, it restarts both, and the sclang of the old bridge stops. With `--frontend-only`, the bridge stays off, for example while the app runs with its own bridge on the same port.
  - When the page connects, the bridge starts sclang, `SCLANG` or the sclang of SuperCollider.app, in the folder of the plugin. Its output goes to the terminal, and to the page. After the page goes, sclang runs for 5 s, then stops.
  - If the stdin of `dev` is a terminal, a pipe or a socket, `dev` writes it to the stdin of sclang. Code ends with a form feed, which Ctrl+L types in a terminal. The shortcuts of Rsbuild stay off, because they read the same terminal.
  - At the end of its stdin, such as Ctrl+D or a closed pipe, `dev` stops, as the dev server of Rsbuild does. A stdin of `/dev/null` or of a file stays unread. If the variable `CI` is set, `dev` keeps running at the end of its stdin.
- `sclang-rpc-bridge build`: builds the page of the plugin with its own `rsbuild.config.ts`, into `dist/frontend`. It also builds its server, into `dist/server/index.mjs`: one bundle of the bridge, which serves the page on the port of the bridge. The bundle loads the addon from `dist/native`, a copy of the addon that `build:native` built last: debug after `npm run build:packages`, release after `npm run build` at the root. `node dist/server/index.mjs` starts it. With `--frontend-only`, it builds only the page.
- `sclang-rpc-bridge lib`: builds the library of the plugin for the app, in `dist/lib`, with parts of its `rsbuild.config.ts`: one ES module, `index.js`, and its `manifest.json`. [docs/plugins.md](../../docs/plugins.md) describes the library, and how to install it.
  - The build empties `dist/lib` first.
  - With `--watch`, it builds again at each change of a file of the plugin, until SIGINT or SIGTERM. A watch build does not empty `dist/lib`: it writes `index.js` and `manifest.json` over the old ones. A change of `plugin.config.ts`, `rsbuild.config.ts` or a `.env` file needs a new start.

## Configuration

The configuration is `bridge` in the `plugin.config.ts` at the root of the plugin:

```ts
export default definePlugin({
  // ...
  bridge: { sclang: "127.0.0.1:57120", port: 57131, lsp: { enabled: true, port: 57132 } },
});
```

- `sclang` is the UDP address of sclang. Its port is the `-u` of the sclang that the bridge starts.
- `port` is the port of the WebSocket, on 127.0.0.1.
- `lsp` is the channel of the language server, in the messages `/lsp` of the WebSocket. `lsp.port` is the TCP port of 127.0.0.1 where sclang dials it, and it must differ from `port`. [docs/bridge.md](../../docs/bridge.md) describes the channel.
- A missing value takes the default above, and so does a plugin without `plugin.config.ts`.
- The commands load `plugin.config.ts` with `loadConfig` of Rsbuild. `dev` reads it again at each start of the dev server.
- The `rsbuild.config.ts` of the plugin passes the same file to `pluginSclangRpc`, which gives its page the URL of the bridge. So the page and the bridge use one port.

## Package scripts

- `npm test`: builds the addon in debug, then runs the unit tests. The tests of `crates/bridge` own the contract of the bridge, and these test its binding.
- `npm run check`: type-checks the package.
- `npm run build`: builds the package with Rslib.
- `npm run build:native`: builds the addon in debug, and with `-- --release` in the profile `release-node`.
