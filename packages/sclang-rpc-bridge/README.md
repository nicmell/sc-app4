# sclang-rpc-bridge

sclang-rpc-bridge holds the tools of a plugin of sc-app: the contract between the app and a plugin, the Rsbuild plugins of both sides, and the CLI to develop a plugin in a browser. The CLI runs a bridge between one WebSocket client and the UDP port of sclang, next to the Rsbuild dev server of the plugin. [docs/bridge.md](../../docs/bridge.md) holds the contract of the bridge, with a warning about its security, and [docs/plugins.md](../../docs/plugins.md) holds the contract of a plugin.

The package holds:

- `src/cli.ts`: the command `sclang-rpc-bridge`, the `bin` of the package.
- `src/bridge.ts`: the bridge, as the function `startBridge`.
- `src/dev.ts`: the command `dev`, with `createRsbuild`, `startDevServer` and its restart.
- `src/settings.ts`: the configuration of the bridge, its defaults, its checks, and `readSettings`, which reads it in `plugin.config.ts`.
- `src/plugin.ts`: the contract between the app and a plugin, and `definePlugin`, as `sclang-rpc-bridge/plugin`. It has no Node imports, because the page of the app bundles it.
- `src/rsbuild.ts`: the Rsbuild plugins of the app and of a plugin, as `sclang-rpc-bridge/rsbuild`.
- `client.d.ts`: the types of the page of a plugin, such as `SCLANG_RPC_URL`, as `sclang-rpc-bridge/client`.
- `test/`: the unit tests, with a fake sclang in UDP.

Rslib builds the package in `dist`, where the `bin` is. Before the commands, run `npm run build` in this folder, or `npm run build:packages` at the root of sc-app.

## Commands

Run them in the folder of a plugin, such as `plugins/example`:

- `sclang-rpc-bridge dev`: starts the Rsbuild dev server of the plugin, with its own `rsbuild.config.ts`, and the bridge before it. When `plugin.config.ts` or `rsbuild.config.ts` changes, it restarts both. With `--no-bridge`, the bridge stays off, as under `tauri dev`, where the app has its own bridge.
- `sclang-rpc-bridge bridge`: runs the bridge alone.
- `sclang-rpc-bridge sclang`: starts `sclang -i rpc` on the UDP port of the configuration, with `SCLANG_RPC_PORT` set to that port. `SCLANG` overrides the path of sclang. When its stdin closes, sclang exits.

## Configuration

The configuration is `dev` in the `plugin.config.ts` at the root of the plugin:

```ts
export default definePlugin({
  // ...
  dev: { sclang: "127.0.0.1:57120", wsPort: 57131 },
});
```

- `sclang` is the UDP address of sclang.
- `wsPort` is the port of the WebSocket, on 127.0.0.1.
- A missing value takes the default above, and so does a plugin without `plugin.config.ts`.
- The commands load `plugin.config.ts` with `loadConfig` of Rsbuild. `dev` reads it again at each start of the dev server.
- The `rsbuild.config.ts` of the plugin passes the same file to `pluginSclangRpc`, which gives its page the URL of the bridge. So the page and the bridge use one port.

## Package scripts

- `npm test`: runs the unit tests.
- `npm run check`: type-checks the package.
- `npm run build`: builds the package with Rslib.
