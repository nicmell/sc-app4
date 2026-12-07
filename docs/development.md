# Development

You work on the app under `tauri dev`, or on a plugin in a browser. Both use the same ports, so they never run together.

## The app

Run:

```bash
npm run tauri dev
```

```mermaid
flowchart LR
  tauri["npm run tauri dev"] --> devtauri["npm run dev:tauri"]
  devtauri --> packages["npm run build:packages"]
  devtauri --> library["lib --watch of the example, into its dist/lib, which appdir/plugins/example links"]
  devtauri --> appdev["dev server of the app :1420"]
  tauri --> process["Tauri process"]
  process --> sclang["sclang :57120"]
  process --> bridge["Rust bridge :57131, and GET /plugins/"]
  process --> window["Window, with the page of :1420"]
  library --> bridge
  window -- "import() of the library" --> bridge
```

- `npm run dev:tauri` is the `beforeDevCommand` of `src-tauri/tauri.conf.json`. It links `appdir/plugins/example` to the `dist/lib` of the example. It builds that library once, before the dev server of the app answers, because the app lists its plugins folder at its start. Then it builds the library again at each change. When the dev server or the watch build exits, it stops the other.
- A change of the example takes effect at a reload of the window. A change of its `plugin.config.ts` needs a new start of `npm run tauri dev`.
- A debug build reads its configuration in `appdir/config/config.json`. [The app](app.md) lists its keys.

## A plugin

1. Install the RPC quark once, with `npm run quark:install`.
2. Start sclang on port 57120: from your IDE, for example VS Code with scide_vscode and the LanguageServer quark, or with `npm run sclang`.
3. Evaluate `plugins/example/main.scd` in that sclang: from your IDE, or with `"main.scd".load` in the terminal of `npm run sclang`. It boots the server, and puts in `~freq` the control bus that the slider follows.
4. Run `npm run dev:plugin`. It builds the packages, then runs `npm run dev` in `plugins/example`, which is `sclang-rpc-bridge dev`.
5. Open `http://localhost:3001`. The page shows the plugin alone, with the status of sclang.

```mermaid
flowchart LR
  ide["sclang of the IDE :57120"]
  dev["npm run dev:plugin"] --> cli["sclang-rpc-bridge dev"]
  cli --> nodebridge["Bridge :57131, through the addon"]
  cli --> devserver["dev server :3001"]
  devserver -- "the page of the plugin" --> browser["Browser"]
  browser -- "WebSocket" --> nodebridge
  nodebridge -- "UDP" --> ide
```

The README of `packages/sclang-rpc-bridge` holds the commands of the CLI. The bridge takes its configuration from `bridge` in the `plugin.config.ts` of the plugin. When `plugin.config.ts` or `rsbuild.config.ts` changes, the dev server restarts, with its bridge.

## Ports

| Port | Protocol | Who listens |
| --- | --- | --- |
| 57120 | UDP | sclang: the sclang of the app, or the sclang of the IDE |
| 57131 | WebSocket, HTTP | The bridge of the app, the bridge of the CLI, or the server of a built plugin, which also serves its page |
| 1420 | HTTP | The dev server of the app, the `devUrl` of `src-tauri/tauri.conf.json` |
| 3001 | HTTP | The dev server of the example plugin alone, under `npm run dev:plugin` |
| 57110 | UDP | scsynth, which `main.scd` of the example boots |

## Tests

- `npm test`: the unit tests of every workspace, with the test runner of Node.
- `npm run test:sclang`: the tests of `packages/sclang-rpc` that start the real sclang, then the type check of the messages that they recorded.
- `cargo test --workspace` at the root: the bridge in `crates/bridge`, and the configuration, sclang as a child process and the plugins folder in `src-tauri`.
- The run-sc-app skill in `.claude/skills` drives the page of the app and the page of a plugin alone in headless Chrome. It also drives the real app.

## Builds

- `npm install` at the root installs the workspaces, then `plugins/example`, which has its own `node_modules` and `package-lock.json`.
- `npm run build:packages` builds the addon of the bridge in debug, then `sclang-rpc` and `sclang-rpc-bridge` with Rslib. The CLI needs the Rust toolchain for the addon.
- `npm run build:native -w sclang-rpc-bridge` builds only the addon, into `packages/sclang-rpc-bridge/native`. With `-- --release`, it builds the profile `release-node`.
- `npm run build` type-checks the packages and builds them, with the release addon. Then it builds the example and the app. The example gets its page alone in `dist/frontend`, its server in `dist/server` and its library in `dist/lib`.
- `npm run tauri build` runs `npm run build`, then builds the release app. The release app has no plugins: a copy of the `dist/lib` of a plugin, as `plugins/<id>` of its configuration directory, installs one.
- New dependencies must be at least 7 days old. `CLAUDE.md` explains how, for npm and for Cargo.
