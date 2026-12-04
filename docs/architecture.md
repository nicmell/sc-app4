# Architecture

Every frontend of sc-app reaches sclang through a bridge, from WebSocket to the UDP port of sclang, where the RPC quark answers. Inside the app, a plugin reaches sclang only through the connection of the page of the app. Alone in a browser, a plugin opens a connection of its own.

## The parts

| Part | Folder | What it is |
| --- | --- | --- |
| The app | `src-tauri` | The Tauri process. It reads `config.json`, starts sclang and the Rust bridge, and opens the window. |
| The page of the app | `src`, at the root | The frontend of the window: the editor, the output panel, the status bar and the slot `panel`. It is the host of Module Federation. |
| `sclang-rpc-plugin` | `packages/sclang-rpc-plugin` | The contract of the plugins, `createParcel`, and the Rsbuild plugins of the app and of a plugin. The plugin of a plugin generates its module `./plugin` from its `plugin.config.ts`. |
| `sclang-rpc` | `packages/sclang-rpc` | The client of the RPC, for the browser and for Node, the connection of a page, and its React bindings. |
| `sclang-rpc-bridge` | `packages/sclang-rpc-bridge` | The CLI to develop a plugin: the Node bridge next to the dev server of the plugin, and sclang. |
| The example plugin | `plugins/example` | The first plugin: a slider that sets the frequency of a synth. It is a project of its own, outside the workspaces. |
| The RPC quark | `quarks/RPC` | The sclang side. It answers the requests that arrive on the UDP port of sclang. |

## In the app

```mermaid
flowchart TB
  subgraph window["Window of the app: src"]
    editor["Editor: Monaco and LSP"]
    parcel["Parcel of the example plugin, in the slot panel"]
    connection["Connection of the page, with a SclangService per plugin"]
    editor --> connection
    parcel --> connection
  end
  subgraph tauri["Tauri process: src-tauri"]
    config[("config.json")]
    bridge["Rust bridge"]
  end
  sclang["sclang -i rpc, with the RPC quark"]
  scsynth["scsynth"]
  files[("plugins/example, or the dev server of the plugin")]
  connection -- "WebSocket :57131" --> bridge
  bridge -- "UDP :57120" --> sclang
  tauri -- "child process" --> sclang
  sclang --> scsynth
  files -- "Module Federation" --> parcel
```

## In the development of a plugin

```mermaid
flowchart TB
  subgraph page["Page of the plugin alone, in a browser"]
    devparcel["Components of the plugin"]
    devconnection["Connection of the page"]
    devparcel --> devconnection
  end
  subgraph cli["sclang-rpc-bridge dev"]
    nodebridge["Node bridge"]
    devserver["Rsbuild dev server :3001"]
  end
  ide["sclang of the IDE, with the RPC quark"]
  devserver -- "index.html and the bundle" --> page
  devconnection -- "WebSocket :57131" --> nodebridge
  nodebridge -- "UDP :57120" --> ide
```

The app and the CLI use the same ports, so they never run together. Under `tauri dev`, the dev server of the plugin runs without its bridge, because the app has its own.

## The workspaces

```mermaid
flowchart LR
  app["sc-app, the root"] --> sdk["sclang-rpc-plugin"]
  app --> rpc["sclang-rpc"]
  example["plugins/example, outside the workspaces"] -. "file: link" .-> sdk
  example -. "file: link" .-> rpc
  example -. "file: link" .-> cli["sclang-rpc-bridge"]
  sdk -- "the settings of the bridge" --> cli
  sdk --> rpc
  cli --> rpc
```

- Inside the repo, the workspaces use the TypeScript sources through the export condition `source`, so the tests and the bundles need no build. The configuration files of Rsbuild run in Node without that condition. They load `sclang-rpc-plugin/rsbuild` from `dist`, so the scripts that start a dev server build the packages first.
- Rslib builds `dist` for the packages. A project outside the repo needs it, because Node does not run TypeScript under `node_modules`.
- The `bin` of the CLI is in `dist`, so `npm run build:packages` comes before the commands that run it.
- The example plugin works as a plugin outside sc-app: its `package.json` links the packages with `file:`, and it uses their `dist`.
- Rsbuild resolves those links in the plugin without their real path, with `resolve.symlinks: false`. The imports of the packages then come from the `node_modules` of the plugin. The plugin thus has one copy of React and one of the Module Federation runtime.
