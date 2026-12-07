# The app

The Tauri process reads its configuration, starts the Rust bridge and opens the window. When the page of the window connects, the bridge starts sclang. The page loads the plugins of the plugins folder and renders their components.

## Start

```mermaid
sequenceDiagram
  participant App as Tauri process
  participant Bridge as Rust bridge
  participant Sclang as sclang
  participant Page as Page of the window
  participant Plugin as Example plugin
  App->>App: read config.json, write the missing keys
  App->>App: with lsp.enabled, bind 127.0.0.1:57132 for the language server
  App->>Bridge: listen on 127.0.0.1:57131, for the WebSocket and GET /plugins/
  Bridge->>Bridge: list the plugins folder, and keep the list in memory
  App->>Page: open the window, with __SCLANG_RPC__ and __SC_APP_PLUGINS_URL__
  Page->>Bridge: open the WebSocket
  Bridge-->>Page: the newest output of sclang, in /stdio
  Bridge->>Bridge: check that nothing listens on the UDP port of sclang
  Bridge->>Sclang: start sclangPath -i rpc -u 57120, with SCLANG_RPC_PORT, a pipe for its stdin and sockets for its output
  Bridge-->>Page: /start with the pid, and the status becomes starting
  Page->>Sclang: hello, through the bridge
  Sclang-->>Page: Info, and the status becomes ready
  Page->>Bridge: GET /plugins/, the list of the plugins
  Page->>Bridge: GET /plugins/example/manifest.json, then import() of /plugins/example/index.js
  Page->>Sclang: eval of the main of each plugin, in the order of the ids
  Page->>Plugin: render the component of the widget in the slot panel
```

- If the UDP port is busy, the bridge starts no sclang, and the status bar shows the error, with the button that starts sclang. Without the check, sclang takes the next free port, and the bridge then talks to the other sclang.
- The app binds the port of the language server before the bridge, and gives the page that port as `lspPort` in `window.__SCLANG_RPC__`. If that port is busy, the log says so, the page gets no `lspPort`, and the app runs without a language server. [The bridge](bridge.md) describes the channel.
- The bridge reads the stdout and the stderr of sclang through Unix sockets. Each chunk goes to the output of the app, the terminal of `tauri dev`, and to the page in `/stdio`. [The bridge](bridge.md) describes the stdio of sclang.
- After the last page goes, sclang runs for 5 s, then stops. A reload of the page keeps it.
- At exit, the app stops the bridge, which closes the stdin of sclang. sclang runs `Main:shutdown`, which quits scsynth with `Server.quitAll`, and exits. After 5 s, the bridge kills it.
- When the app dies, the pipe of the stdin of sclang closes, and sclang exits the same way.

## Configuration

The app reads `config.json` in one of two places:

- In a debug build with `SC_APP_DIR`, in `SC_APP_DIR/config`. The script `npm run tauri` sets `SC_APP_DIR` to `appdir`, which git ignores.
- Otherwise, in the configuration directory of the app: `~/Library/Application Support/com.nick.sc-app/config.json` on macOS.

The app writes the missing keys back with their defaults, and keeps the other keys.

| Key | Default | Meaning |
| --- | --- | --- |
| `sclang` | `127.0.0.1:57120` | The UDP address of sclang. Its port is the `-u` of sclang. |
| `port` | `57131` | The port of the WebSocket of the bridge, on 127.0.0.1. |
| `sclangPath` | `/Applications/SuperCollider.app/Contents/MacOS/sclang` | The sclang that the bridge starts. |
| `lsp.enabled` | `true` | Whether the app opens the channel of the language server. |
| `lsp.port` | `57132` | The TCP port of 127.0.0.1 where the bridge waits for sclang, for the language server. It must be from 1 to 65535, and differ from `port`. The page gets it as `lspPort` in `window.__SCLANG_RPC__`. |

An older `config.json` can hold the key `plugins`, the catalog of the app before the plugins folder. It can also hold the key `stdio`, from before the stdio was always on. The app keeps both keys, and ignores them.

## The plugins folder

Each folder of the plugins folder holds the library of one plugin. [Plugins](plugins.md) describes the library and how to install one. The server of the Rust bridge serves the folder to the page:

- In a debug build with `SC_APP_DIR`, it is `SC_APP_DIR/plugins`, next to the folder of `config.json`. The script `npm run tauri` sets `SC_APP_DIR` to `appdir`. `npm run dev:tauri` links `appdir/plugins/example` to the `dist/lib` of the example, and builds that library.
- Otherwise, it is `plugins` in the configuration directory of the app: `~/Library/Application Support/com.nick.sc-app/plugins` on macOS. A new release app has no plugins: a copy of the `dist/lib` of a plugin, as `plugins/<id>` in that folder, installs one.
- At its start, the app lists the folders that hold a `manifest.json`, in the order of their names, and keeps the list in memory. `GET /plugins/` answers it as JSON: the id of each plugin, and the URL of its folder. A new plugin needs a new start of the app.
- The page gets the URL of the list as `window.__SC_APP_PLUGINS_URL__`. `src-tauri/src/plugins.rs` holds the list, the checks of the paths and the two routes, which the app gives the bridge.
- `GET /plugins/<path>` answers a file of the folder, with its content type, `Access-Control-Allow-Origin: *` and `Cache-Control: no-cache`. The page has another origin, so even a 404 allows it.
- A path with a component that is not a plain name, such as `..`, gets 404. A symbolic link inside the folder still works.

## The page

- `main.tsx` is the entry. It renders `App` under a `SclangRpcProvider`, with the `SclangService` of the plugins.
- `connection.ts` holds the connection of the page, from `connectSclang` of `sclang-rpc`, and the `SclangService` that the plugins share.
- `connection.ts` gives each chunk of `/stdio` to `appendStdio` of `output.ts`, so the output panel shows what sclang posts. Cmd+Enter writes the code and a form feed to the stdin of sclang. Cmd+. writes `thisProcess.stop` and an escape there, as SC IDE does, so it runs after the code that waits in stdin.
- `plugins/` fetches the list at `window.__SC_APP_PLUGINS_URL__` once per page. It puts the shared modules in their registry, and imports the library of each plugin. At the first answer of each new sclang, by its pid, it evaluates the `main` of each plugin, in the order of the ids. A new WebSocket to the same sclang evaluates nothing. `PluginSlot` renders the component of each widget inside an error boundary. It also shows the plugins that did not load.
- If `window.__SCLANG_RPC__` has `lspPort`, `lsp.ts` starts a language client. It answers `initialize` with the six capabilities of the LanguageServer quark that the single editor of the page uses. They are the sync of the text, completion, hover, signature help, document symbols and folding ranges.
- The sync sends the whole text, not the ranges of a change, because the page cannot know which `LSPDocument` the sclang uses. The `LSPDocument` of the quark applies a ranged edit at a byte offset, which breaks a line with non-ASCII text. While the user types, vscode-languageclient sends the whole text at most every 250 ms, and before each request.
- The editor cannot use the other capabilities of the quark:
  - The lenses show `▶ EVALUATE` above each block, and run `supercollider.evaluateSelection`, a command that the editor does not have.
  - Definitions, declarations, implementations and references point to files of the class library, which the editor cannot open. F12 opened a peek with an empty preview, and threw an error.
  - The formatting adds "Format Document" to the context menu. On-type formatting and selection ranges change the keys of the editor.
  - The workspace symbols have no UI in the editor: Cmd+T opens nothing.
  - The commands of `executeCommandProvider` have no caller, and the language client ignores the custom capabilities of the quark.
- The connection, the language client and the VS Code services must run once per page. A hot update of one of them reloads the page.

The status bar follows the connection:

```mermaid
stateDiagram-v2
  state "connecting" as connecting
  state "starting" as starting
  state "ready" as ready
  state "sclang-gone" as sclang_gone
  state "stopped" as stopped
  state "bridge-gone" as bridge_gone
  state "replaced" as replaced
  state "failed" as failed
  [*] --> connecting
  [*] --> failed: the page has no bridge, or its error
  connecting --> starting: /start
  connecting --> stopped: /stop, as when sclang cannot start
  connecting --> bridge_gone: the WebSocket does not open
  starting --> ready: hello answers
  ready --> sclang_gone: unreachable
  sclang_gone --> ready: hello answers
  ready --> starting: /start with a new pid
  starting --> stopped: /stop
  ready --> stopped: /stop
  sclang_gone --> stopped: /stop
  stopped --> starting: the button, then /start
  ready --> bridge_gone: the WebSocket closes
  bridge_gone --> connecting: a new WebSocket
  ready --> replaced: the bridge closes it with 4002
  replaced --> [*]
```

- From `/start` to the answer of `hello`, the status is `starting`. In `starting` and `sclang-gone`, the page says hello again a second after each failure. A sclang without the RPC quark keeps the status at `starting`.
- `stopped` shows the reason of `/stop`, such as `exited with code 0`. `/stop` fails the requests that wait for an answer.
- The button of the status bar stops sclang in `starting`, `ready` and `sclang-gone`, and starts it in `stopped`.
- In `bridge-gone`, the page opens a new WebSocket every second. Once one opens, the status is `connecting` until `/start` or `/stop`. During a stop of sclang, the bridge sends them at the end of the stop.
- In `replaced`, the page stops, because another page took the bridge.
