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
  process --> bridge["Rust bridge :57131, and GET /plugins/"]
  process --> window["Window, with the page of :1420"]
  bridge -- "when the page connects" --> sclang["sclang :57120"]
  library --> bridge
  window -- "import() of the library" --> bridge
```

- `npm run dev:tauri` is the `beforeDevCommand` of `src-tauri/tauri.conf.json`. It links `appdir/plugins/example` to the `dist/lib` of the example. It builds that library once, before the dev server of the app answers, because the app lists its plugins folder at its start. Then it builds the library again at each change. When the dev server or the watch build exits, it stops the other.
- A change of the example takes effect at a reload of the window. A change of its `plugin.config.ts` needs a new start of `npm run tauri dev`.
- A debug build reads its configuration in `appdir/config/config.json`. [The app](app.md) lists its keys.

## A plugin

1. Install the RPC quark once, with `npm run quark:install`.
2. Run `npm run dev:plugin`. It builds the packages, then runs `npm run dev` in `plugins/example`, which is `sclang-rpc-bridge dev`.
3. Open `http://localhost:3001`. The page shows the plugin alone, with the status of sclang. When the page connects, the bridge starts sclang on port 57120, in `plugins/example`.
4. Evaluate `plugins/example/main.scd`: type `"main.scd".load` in the terminal of `npm run dev:plugin`, then Ctrl+L and Enter. `dev` writes its stdin to the stdin of sclang, which runs the code at the form feed of Ctrl+L. It boots the server, and puts in `~freq` the control bus that the slider follows.

```mermaid
flowchart LR
  dev["npm run dev:plugin"] --> cli["sclang-rpc-bridge dev"]
  cli --> nodebridge["Bridge :57131, through the addon"]
  cli --> devserver["dev server :3001"]
  devserver -- "the page of the plugin" --> browser["Browser"]
  browser -- "WebSocket" --> nodebridge
  nodebridge -- "when the page connects" --> sclang["sclang :57120"]
  terminal["The terminal of dev"] -- "stdin" --> nodebridge
```

- The README of `packages/sclang-rpc-bridge` holds the commands of the CLI. The bridge takes its configuration from `bridge` in the `plugin.config.ts` of the plugin.
- When `plugin.config.ts` or `rsbuild.config.ts` changes, the dev server restarts, with a new bridge. The sclang of the old bridge stops, and the page starts a new one.
- After the page goes, sclang runs for 5 s, then stops. A reload of the page keeps it.
- At the end of its stdin, such as Ctrl+D, `dev` stops, as the dev server of Rsbuild does. If the variable `CI` is set, `dev` keeps running.

## Ports

| Port | Protocol | Who listens |
| --- | --- | --- |
| 57120 | UDP | sclang, which the bridge of the app or of the CLI starts |
| 57131 | WebSocket, HTTP | The bridge of the app, the bridge of the CLI, or the server of a built plugin, which also serves its page |
| 1420 | HTTP | The dev server of the app, the `devUrl` of `src-tauri/tauri.conf.json` |
| 3001 | HTTP | The dev server of the example plugin alone, under `npm run dev:plugin` |
| 57110 | UDP | scsynth, which `main.scd` of the example boots |

## Tests

- `npm test`: the unit tests of every workspace, with the test runner of Node.
- `npm run test:sclang`: the tests of `packages/sclang-rpc` that start the real sclang, then the type check of the messages that they recorded.
- `cargo test --workspace` at the root: the bridge and the life of sclang in `crates/bridge`, and the configuration and the plugins folder in `src-tauri`.
- The run-sc-app skill in `.claude/skills` drives the page of the app and the page of a plugin alone in headless Chrome. It also drives the real app.

## Builds

- `npm install` at the root installs the workspaces, then `plugins/example`, which has its own `node_modules` and `package-lock.json`.
- `npm run build:packages` builds the addon of the bridge in debug, then `sclang-rpc` and `sclang-rpc-bridge` with Rslib. The CLI needs the Rust toolchain for the addon.
- `npm run build:native -w sclang-rpc-bridge` builds only the addon, into `packages/sclang-rpc-bridge/native`. With `-- --release`, it builds the profile `release-node`.
- `npm run build` type-checks the packages and builds them, with the release addon. Then it builds the example and the app. The example gets its page alone in `dist/frontend`, its server in `dist/server` and its library in `dist/lib`.
- `npm run tauri build` runs `npm run build`, then builds the release app. The release app has no plugins: a copy of the `dist/lib` of a plugin, as `plugins/<id>` of its configuration directory, installs one.
- New dependencies must be at least 7 days old. `CLAUDE.md` explains how, for npm and for Cargo.
