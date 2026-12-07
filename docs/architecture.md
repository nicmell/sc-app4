# Architecture

Every frontend of sc-app reaches sclang through a bridge, from WebSocket to the UDP port of sclang, where the RPC quark answers. When a page connects, the bridge starts sclang. Inside the app, a plugin reaches sclang only through the connection of the page of the app. Alone in a browser, a plugin opens a connection of its own.

## The parts

| Part | Folder | What it is |
| --- | --- | --- |
| The app | `src-tauri` | The Tauri process. It reads `config.json`, starts the Rust bridge, and opens the window. It gives the bridge the routes of its plugins folder, and stops the bridge at its exit. |
| The bridge | `crates/bridge` | The crate `sclang-bridge`: the bridge between one WebSocket client and sclang. It starts sclang, with a pipe for its stdin and sockets for its output. It carries the RPC, the stdio of sclang and the channel of the language server. The app links it. The root `Cargo.toml` holds the workspace of the crates. |
| The addon of the bridge | `crates/bridge-node` | The bridge as a Node addon, built with napi-rs. `sclang-rpc-bridge` loads it. |
| The page of the app | `src`, at the root | The frontend of the window: the editor, the output panel, the status bar and the slot `panel`. It imports the libraries of the plugins. |
| `sclang-rpc` | `packages/sclang-rpc` | The client of the RPC, for the browser and for Node, the connection of a page, and its React bindings. |
| `sclang-rpc-bridge` | `packages/sclang-rpc-bridge` | The tools of a plugin. `sclang-rpc-bridge/plugin` holds the contract of the plugins, and `sclang-rpc-bridge/rsbuild` the Rsbuild plugin of the page of a plugin alone. The CLI builds the page of a plugin with its server, and its library for the app. It also runs the bridge, through its addon, next to the dev server of the plugin. The bridge starts sclang. |
| The example plugin | `plugins/example` | The first plugin: a slider that sets the frequency of a synth. It is a project of its own, outside the workspaces. |
| The RPC quark | `quarks/RPC` | The sclang side. It answers the requests that arrive on the UDP port of sclang. |

## In the app

```mermaid
flowchart TB
  subgraph window["Window of the app: src"]
    editor["Editor: Monaco and LSP"]
    component["Component of the example plugin, in the slot panel"]
    connection["Connection of the page, with one SclangService for the plugins"]
    editor --> connection
    component --> connection
  end
  subgraph tauri["Tauri process: src-tauri"]
    config[("config.json")]
    bridge["Rust bridge, and GET /plugins/"]
  end
  sclang["sclang -i rpc, with the RPC quark"]
  scsynth["scsynth"]
  files[("plugins/example in the plugins folder: manifest.json and index.js")]
  connection -- "WebSocket :57131" --> bridge
  editor -- "the language client, on the WebSocket" --> connection
  bridge -- "UDP :57120" --> sclang
  sclang -- "TCP :57132, the language server" --> bridge
  bridge -- "child process" --> sclang
  sclang -- "stdout and stderr, through Unix sockets" --> bridge
  bridge -- "stdin, through a pipe" --> sclang
  sclang --> scsynth
  files --> bridge
  bridge -- "import() of the library" --> component
```

## In the development of a plugin

```mermaid
flowchart TB
  subgraph page["Page of the plugin alone, in a browser"]
    devcomponents["Components of the plugin"]
    devconnection["Connection of the page"]
    devcomponents --> devconnection
  end
  subgraph cli["sclang-rpc-bridge dev"]
    nodebridge["Bridge, through the addon"]
    devserver["Rsbuild dev server :3001"]
  end
  devsclang["sclang -i rpc, with the RPC quark"]
  terminal["The terminal of dev"]
  devserver -- "index.html and the bundle" --> page
  devconnection -- "WebSocket :57131" --> nodebridge
  nodebridge -- "child process, UDP :57120" --> devsclang
  terminal -- "stdin of dev, to the stdin of sclang" --> nodebridge
```

The app and the CLI use the same ports, so they never run together. Under `tauri dev`, no dev server of the plugin runs: the app takes the library of the plugin from its plugins folder.

## The workspaces

```mermaid
flowchart LR
  app["sc-app, the root"] --> cli["sclang-rpc-bridge"]
  app --> rpc["sclang-rpc"]
  example["plugins/example, outside the workspaces"] -. "file: link" .-> cli
  example -. "file: link" .-> rpc
  cli --> rpc
```

- Inside the repo, the workspaces use the TypeScript sources through the export condition `source`, so the tests and the bundles need no build. The `rsbuild.config.ts` of the example runs in Node without that condition. It loads `sclang-rpc-bridge/rsbuild` from `dist`, so the scripts that start a dev server build the packages first.
- Rslib builds `dist` for the packages. A project outside the repo needs it, because Node does not run TypeScript under `node_modules`.
- The `bin` of the CLI is in `dist`, so `npm run build:packages` comes before the commands that run it.
- The example plugin works as a plugin outside sc-app: its `package.json` links the packages with `file:`, and it uses their `dist`.
- Rsbuild resolves those links in the plugin without their real path, with `resolve.symlinks: false`. The imports of the packages then come from the `node_modules` of the plugin. The page alone thus has one copy of React. The library of the plugin takes React from the page of the app, so it has none.
