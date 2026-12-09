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
- A change of the example takes effect at a reload of the window. The reload also starts sclang again, so a change of its classes takes effect too. A change of its `plugin.config.ts` needs a new start of `npm run tauri dev`.
- A debug build reads its configuration in `appdir/config/config.json`. [The app](app.md) lists its keys.

## A plugin

1. Install the RPC quark once, with `npm run quark:install`.
2. Start sclang on port 57120 with the include path of the example: `npm run sclang`, or your IDE with `--include-path plugins/example/sclang`, for example VS Code with scide_vscode and the LanguageServer quark. When sclang starts, the class `Example` boots the server, and puts in `~freq` the control bus that the slider follows. The methods of the scope come from `apis/example.rpc.scd`.
3. Run `npm run dev:plugin`. It builds the packages, then runs `npm run dev` in `plugins/example`, which is `rs dev`.
4. Open `http://localhost:3001`. The page shows the plugin alone, with the status of sclang.

```mermaid
flowchart LR
  ide["sclang of the IDE :57120"]
  dev["npm run dev:plugin"] --> rs["rs dev"]
  rs --> nodebridge["Node bridge of pluginBridge :57131"]
  rs --> devserver["dev server :3001"]
  devserver -- "the page of the plugin" --> browser["Browser"]
  browser -- "WebSocket" --> nodebridge
  nodebridge -- "UDP" --> ide
```

The `rstack.config.ts` of the example gives the options of the bridge to `pluginBridge`. When `rstack.config.ts` changes, the dev server restarts, with its bridge. The README of `packages/sclang-rpc-bridge` describes both Rstack plugins.

`npm run dev -w sclang-rpc-bridge` runs the bridge alone, on 57131, for sclang at UDP 57120. Its flags `--ws-port` and `--sclang` change both.

## Ports

| Port  | Protocol        | Who listens                                                                                                      |
| ----- | --------------- | ---------------------------------------------------------------------------------------------------------------- |
| 57120 | UDP             | sclang: the sclang of the app, or the sclang of the IDE                                                          |
| 57131 | WebSocket, HTTP | The Rust bridge of the app, or the Node bridge: the bridge of `pluginBridge` under `rs dev`, or the bridge alone |
| 1420  | HTTP            | The dev server of the app, the `devUrl` of `src-tauri/tauri.conf.json`                                           |
| 3001  | HTTP            | The dev server of the example plugin alone, under `npm run dev:plugin`                                           |
| 57110 | UDP             | scsynth. When sclang starts, the class `Example` of the example boots it                                         |

## Tests

- `npm test`: the unit tests of every workspace, with the test runner of Node.
- `npm run test:sclang`: the tests of `packages/sclang-rpc` that start the real sclang, then the type check of the messages that they recorded.
- `cargo test` in `src-tauri`: the configuration, sclang as a child process, the plugins folder and the Rust bridge.
- The run-sc-app skill in `.claude/skills` drives the page of the app and the page of a plugin alone in headless Chrome. It also drives the real app.

## Builds

- `npm install` at the root installs the workspaces, then `plugins/example`, which has its own `node_modules` and `package-lock.json`.
- `npm run build:packages` builds `sclang-rpc` and `sclang-rpc-bridge` with Rslib.
- `npm run build` type-checks the packages and builds them. Then it builds the example and the app. The example gets its page alone in `dist/frontend`, with `rs build`, and its library in `dist/lib`, with `rs lib`.
- `npm run tauri build` runs `npm run build`, then builds the release app. The release app has no plugins: a copy of the `dist/lib` of a plugin, as `plugins/<id>` of its configuration directory, installs one.
- New dependencies must be at least 7 days old. `CLAUDE.md` explains how, for npm and for Cargo.
