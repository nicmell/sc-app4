# The app

The Tauri process reads its configuration, starts the Rust bridge and opens the window. The page of the window asks the app to start sclang, with the include paths of the plugins. Then it connects to sclang through the bridge, loads the plugins of the plugins folder and renders their components.

## Start

```mermaid
sequenceDiagram
  participant App as Tauri process
  participant Bridge as Rust bridge
  participant Page as Page of the window
  participant Sclang as sclang
  participant Plugin as A plugin
  App->>App: read config.json, write the missing keys
  App->>Bridge: listen on 127.0.0.1:57131, for the WebSocket and GET /plugins/
  Bridge->>Bridge: list the plugins folder, and keep the list in memory
  App->>Page: open the window, with __SCLANG_RPC__ and __SC_APP_PLUGINS_URL__
  Page->>Page: show the loader and the output panel
  Page->>App: start_sclang, with a channel
  App->>App: stop the sclang that runs, read the includePaths of each mf-manifest.json, check the UDP port
  App->>Sclang: start sclangPath -i rpc -u 57120 --include-path ..., with SCLANG_RPC_PORT
  Sclang-->>Page: stdout and stderr, through the channel, to the output panel
  Page->>Bridge: open the WebSocket
  Page->>Sclang: hello, through the bridge, until sclang answers
  Sclang-->>Page: Info: the status becomes ready, and the loader goes
  Page->>Bridge: GET /plugins/, the list of the plugins
  Page->>Bridge: for each plugin, GET its mf-manifest.json under /plugins/, then the remote entry and the files of each expose, through the runtime of Module Federation
  Page->>Plugin: render the component of each widget in the plugin panel, with its default props
```

- The page calls `start_sclang` once per load. At a reload of the window, the command stops sclang, which quits its servers, and starts a new one. The classes of the plugins compile again, and nothing of the old page stays.
- sclang runs in a process group of its own, with what it starts, such as scsynth. When sclang exits, the app gives the rest of the group 2 s to end, then kills it. A scsynth that was still booting gets no /quit from `Server.quitAll`, and a killed sclang quits nothing. Such a scsynth holds the UDP port of sclang, because it inherits its socket, and no new sclang can start on that port.
- The page imports its connection, its language client and its plugins after the answer of `start_sclang`. So it never greets the sclang that the command stops.
- Until sclang answers, a loader covers the editor and the plugin panel, and the output panel shows the output of sclang. If the command fails, or sclang exits before it answers, the loader says so. A class library that does not compile makes sclang exit, and the output panel shows the errors.
- The command answers the pid of sclang, its include paths, and the problems of the manifests whose include paths it refused. The page shows the problems with the plugins that did not load. The command reads the manifests at each start, so the classes of a rebuilt plugin count after a reload. It reads only the plugins that the app listed at its start. It skips a manifest of another version, of another plugin, or without widgets, which the page refuses too. A manifest with a widget that is not valid still gives its include paths, though the page refuses it.
- If the UDP port is busy, the command fails, and starts no sclang. Without the check, sclang takes the next free port, and the bridge then talks to the other sclang. The page then keeps the loader, and writes the error to the output panel. It does not connect, because what answers on that port is not the sclang of the app.
- Each chunk of stdout and stderr goes to the channel, and to the output of the app: the terminal of `tauri dev`. The app reads the pipes after a reload too, because sclang blocks once a pipe is full. The exit of sclang goes to the channel after its last chunk.
- At exit, the app closes the stdin of sclang. sclang runs `Main:shutdown`, which quits scsynth with `Server.quitAll`, and exits. After 5 s, the app kills it, then the rest of its group.
- When the app dies, the pipe closes, and sclang exits the same way. sclang ignores SIGPIPE: otherwise its first write to the pipes of a dead app kills it before it quits scsynth.
- Outside Tauri, in the dev server of the app or in the driver of run-sc-app, the page starts no sclang and shows no loader. It connects to the sclang that runs.

## Configuration

The app reads `config.json` in one of two places:

- In a debug build with `SC_APP_DIR`, in `SC_APP_DIR/config`. The script `yarn tauri` sets `SC_APP_DIR` to `appdir`, which git ignores.
- Otherwise, in the configuration directory of the app: `~/Library/Application Support/com.nick.sc-app/config.json` on macOS.

The app writes the missing keys back with their defaults, and keeps the other keys.

| Key          | Default                                                 | Meaning                                                    |
| ------------ | ------------------------------------------------------- | ---------------------------------------------------------- |
| `sclang`     | `127.0.0.1:57120`                                       | The UDP address of sclang. Its port is the `-u` of sclang. |
| `wsPort`     | `57131`                                                 | The port of the WebSocket of the bridge, on 127.0.0.1.     |
| `sclangPath` | `/Applications/SuperCollider.app/Contents/MacOS/sclang` | The sclang that the app starts.                            |

An older `config.json` can hold the key `plugins`, the catalog of the app before the plugins folder. The app keeps it, and ignores it.

## The plugins folder

Each folder of the plugins folder holds the library of one plugin. [Plugins](plugins.md) describes the library and how to install one. The server of the Rust bridge serves the folder to the page:

- In a debug build with `SC_APP_DIR`, it is `SC_APP_DIR/plugins`, next to the folder of `config.json`. The script `yarn tauri` sets `SC_APP_DIR` to `appdir`. `yarn dev:tauri` links `appdir/plugins/<id>` to the `dist/lib` of each plugin of `plugins/`, and builds each library. It removes the link of a plugin that left `plugins/`.
- Otherwise, it is `plugins` in the configuration directory of the app: `~/Library/Application Support/com.nick.sc-app/plugins` on macOS. A new release app has no plugins: a copy of the `dist/lib` of a plugin, as `plugins/<id>` in that folder, installs one.
- At its start, the bridge lists the folders that hold a `mf-manifest.json`, in the order of their names, and keeps the list in memory. `GET /plugins/` answers it as JSON: the id of each plugin, and the URL of its folder. A new plugin needs a new start of the app.
- The page gets the URL of the list as `window.__SC_APP_PLUGINS_URL__`. `src-tauri/src/plugins.rs` holds the list and the checks of the paths.
- `GET /plugins/<path>` answers a file of the folder, with its content type, `Access-Control-Allow-Origin: *` and `Cache-Control: no-cache`. The page has another origin, so even a 404 allows it.
- A path with a component that is not a plain name, such as `..`, gets 404. A symbolic link inside the folder still works.

## The page

- `main.tsx` is the entry. Inside Tauri, it shows the loader, and starts sclang through `sclang.ts`. After the answer, it imports `App`, the connection and the language client. Then it renders `App` under a `SclangRpcProvider`, with the `SclangService` of the plugins.
- `sclang.ts` holds the start of sclang and its state. `sclang-events.ts` decodes the events of the channel: each stream has a `TextDecoder` of its own, because a chunk can end inside a UTF-8 character.
- `Shell.tsx` is the layout of the window: the editor, the output panel, the status bar, the plugin panel and the loader. They come from `ui-components`:
  - Two `ResizablePanelGroup`s hold the editor over the output panel, 68 and 32, beside the plugin panel, 50 and 50. A drag on a handle resizes them, until the next reload.
  - The output panel is a `LogView`, with a Clear button that empties it.
  - The status bar is a `StatusBar`. `Shell.tsx` gives it the text and the light of the status of the connection: on while sclang is ready, blinking while the page connects, and in the destructive tone otherwise.
  - The loader is a `Spinner` in an `Empty`. A plugin that does not load, and a widget that fails, show a destructive `Alert`.
- The page imports the sheet of `ui-components` before `App.css`, from the `dist` of the package. The window and the controls of the plugins follow the color scheme of the system. `App.css` keeps the font of the window, and takes its colors from the tokens.
- `editor/services.ts` gives the editor GitHub Dark or GitHub Light, by the `color-scheme` that the sheet gives `<html>`: that of its class, else that of the system. When the system or the class of `<html>` changes the scheme, it gives the editor the other theme with `updateUserConfiguration`.
- The sheet holds the preflight of Tailwind CSS, a reset of the defaults of the browser, for the whole page. `App.css` undoes it where the window relies on those defaults, so the window looks as before the sheet:
  - `:root` gets back `line-height: normal` and `tab-size: 8`, which the output panel inherits.
  - Inside Monaco and its menus, a rule of `all: revert` at zero specificity gives back the defaults of the browser. Monaco leaves several properties to them, such as the bullets of lists, the size of headings and the margins of quotes in its hovers. The rules of Monaco still win, because each one is more specific.
  - The smoke test of run-sc-app checks those values.
- `connection.ts` holds the connection of the page, from `connectSclang` of `sclang-rpc`, and the `SclangService` that the plugins share.
- `plugins/` fetches the list at `window.__SC_APP_PLUGINS_URL__` once per page. It creates the runtime of Module Federation with the shared modules of the page, and registers the library of each plugin as a remote. `PluginSlot` renders the component of each widget, with the default props of its manifest, inside an error boundary. It also shows the plugins that did not load, and the problems of the include paths.
- The dev server compiles each `import()` at its start. Rsbuild 2 compiles them lazily by default, and the lazy chunk of `main.tsx` reloads the page at its first load, which starts sclang twice.
- The start of sclang, the connection, the language client and the VS Code services must run once per page. A hot update of one of them reloads the page.

The status bar follows the connection:

```mermaid
stateDiagram-v2
  state "connecting" as connecting
  state "ready" as ready
  state "sclang-gone" as sclang_gone
  state "bridge-gone" as bridge_gone
  state "replaced" as replaced
  state "failed" as failed
  [*] --> connecting
  [*] --> failed: the page has no bridge, or its error
  connecting --> ready: hello answers
  connecting --> sclang_gone: hello fails
  connecting --> bridge_gone: the WebSocket does not open
  ready --> sclang_gone: unreachable
  sclang_gone --> ready: an evaluation succeeds, and hello answers
  ready --> bridge_gone: the WebSocket closes
  sclang_gone --> bridge_gone: the WebSocket closes
  bridge_gone --> ready: a new WebSocket, and hello answers
  bridge_gone --> sclang_gone: a new WebSocket, and hello fails
  ready --> replaced: the bridge closes it with 4002
  replaced --> [*]
```

In `bridge-gone`, the page opens a new WebSocket every second. In `replaced`, it stops, because another page took the bridge.
