# Architecture

Every frontend of sc-app reaches sclang through a bridge, from WebSocket to the UDP port of sclang, where the RPC quark answers. Inside the app, a plugin reaches sclang only through the connection of the page of the app. Alone in a browser, a plugin opens a connection of its own.

## The parts

| Part                | Folder                       | What it is                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The app             | `src-tauri`                  | The Tauri process. It reads `config.json`, starts the Rust bridge and opens the window. When the page asks, it starts sclang with the include paths of the plugins. The server of the bridge also serves the plugins folder.                                                                                                                      |
| The page of the app | `src`, at the root           | The frontend of the window: the editor, the output panel, the status bar and the slot `panel`. It imports the libraries of the plugins.                                                                                                                                                                                                           |
| `sclang-rpc`        | `packages/sclang-rpc`        | The client of the RPC, for the browser and for Node, the connection of a page, and its React bindings.                                                                                                                                                                                                                                            |
| `sclang-rpc-bridge` | `packages/sclang-rpc-bridge` | The tools of a plugin. `sclang-rpc-bridge/plugin` holds the contract of the plugins. `sclang-rpc-bridge/rstack` holds the Rsbuild plugins of `rs dev`, `rs build` and `rs lib`: `pluginBridge` for the page alone, and `pluginLibrary` for the library. The package also holds the Node bridge, which `pluginBridge` runs next to the dev server. |
| `ui-components`     | `packages/ui-components`     | The shared UI of the app and the plugins: the controls of audio/ui over shadcn/ui, with a light and a dark variant, and a demo page. The page of the app holds the one copy, which the libraries of the plugins take.                                                                                                                             |
| The example plugin  | `plugins/example`            | The first plugin. A fader, a knob and a rocker switch set the frequency, the position and the gate of a synth. A scope shows the output busses. It is a project of its own, outside the workspaces.                                                                                                                                               |
| The RPC quark       | `quarks/RPC`                 | The sclang side. It answers the requests that arrive on the UDP port of sclang.                                                                                                                                                                                                                                                                   |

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
  bridge -- "UDP :57120" --> sclang
  tauri -- "child process" --> sclang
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
  subgraph rs["rs dev of the plugin"]
    nodebridge["Node bridge of pluginBridge"]
    devserver["Rsbuild dev server :3001"]
  end
  ide["sclang of the IDE, with the RPC quark"]
  devserver -- "index.html and the bundle" --> page
  devconnection -- "WebSocket :57131" --> nodebridge
  nodebridge -- "UDP :57120" --> ide
```

The app and `rs dev` use the same ports, so they never run together. Under `tauri dev`, no dev server of the plugin runs: the app takes the library of the plugin from its plugins folder.

## The workspaces

```mermaid
flowchart LR
  app["sc-app, the root"] --> tools["sclang-rpc-bridge"]
  app --> rpc["sclang-rpc"]
  example["plugins/example, outside the workspaces"] -. "portal: link" .-> tools
  app --> ui["ui-components"]
  example -. "portal: link" .-> rpc
  example -. "portal: link" .-> ui
  tools --> rpc
```

- Inside the repo, the workspaces use the TypeScript sources through the export condition `source`, so the tests and the bundles need no build. The `rstack.config.ts` of the example runs in Node without that condition. It loads `sclang-rpc-bridge/rstack` from `dist`, so the scripts that start a dev server build the packages first.
- Rslib builds `dist` for the packages. A project outside the repo needs it, because Node does not run TypeScript under `node_modules`. The sheet of `ui-components` exists only in `dist`, because Tailwind CSS compiles it: the app and the example both take it from there.
- The example plugin works as a plugin outside sc-app: its `package.json` links the packages with `portal:`, and it uses their `dist`.
- Rsbuild resolves those links in the plugin without their real path, with `resolve.symlinks: false`. The imports of the packages then come from the `node_modules` of the plugin. The page alone thus has one copy of React. The library of the plugin takes React and `ui-components` from the page of the app, so it has none.
