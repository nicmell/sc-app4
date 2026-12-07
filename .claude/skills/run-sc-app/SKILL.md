---
name: run-sc-app
description: Build, run, test, screenshot and drive sc-app, the Tauri IDE for SuperCollider. Use it to start or run the app, or to take a screenshot of its window. Use it to click or type in its editor, and to check Cmd+Enter, Cmd+., completion or hover. Use it to run the tests, or to check a frontend, Rust or sclang bridge change in the running app.
---

sc-app is a Tauri 2 app for macOS: a React frontend with the Monaco editor of monaco-vscode-api, and a Rust core with a bridge from WebSocket to the UDP port of sclang. When a page connects, the bridge starts sclang as a child process on that port. It stops sclang 5 s after the page goes. Drive the app from the repo root in one of two ways:

- `node .claude/skills/run-sc-app/driver.mjs` runs the page of the app in headless Chrome, with a fake WebSocket to the bridge. With `--real`, it uses the real bridge and sclang. It never touches the desktop. Use it first for editor changes.
- `.claude/skills/run-sc-app/app.sh` launches the real app, whose page then starts sclang. It takes screenshots of the window, and sends clicks and keys. Clicks and keys bring sc-app to the front of the user's desktop.

The Rust core and the sclang bridge have their own tests. See [Test](#test).

## Prerequisites

You need macOS with:

- SuperCollider 3.14 in `/Applications/SuperCollider.app`
- the RPC quark installed in sclang: run `npm run quark:install` once. Without it, sclang never answers the bridge, and the status bar stays at `sclang: starting…`.
- the LanguageServer quark, for completion and hover: `Quarks.install("LanguageServer")` in sclang. Without it the editor works without them.
- Google Chrome in `/Applications/Google Chrome.app`. `CHROME` overrides the path.
- Node 24, for the WebSocket built into `driver.mjs`
- npm 11 and stable Rust

For `app.sh`, the app that hosts the agent's terminal needs the Accessibility and Screen Recording permissions. On this machine that app is RustRover.

## Setup and build

```bash
npm install
npm run build
cargo build
```

## Run (agent path)

### Editor in headless Chrome

```bash
node .claude/skills/run-sc-app/driver.mjs smoke
```

The smoke test runs 27 checks. If they all pass, it exits with 0:

- Cmd+Enter on the cursor line, on a selection, on a block and inside a region without a selection. It writes the code and a form feed to the stdin of sclang.
- no line inserted by Cmd+Enter, and the flash of the evaluated code
- a result and an error in the output panel
- Cmd+. writes `thisProcess.stop` and an escape to stdin, without Quick Fix, and six token colors
- the ring of the output at the start, and once after a reconnection
- the texts of the status bar, `unreachable` from the bridge, and an evaluation that makes sclang ready again
- the stop button and the start button of the status bar
- the scrolling of the output panel, and one WebSocket under StrictMode

The fake bridge sends the ring of the output at each open. Then, if its fake sclang does not run, it starts one. It sends `/start`, as the bridge does. It answers `/stop` with `exited with code 0`, and `/start` with a new pid.

With `SC_APP_PLUGINS_DIR`, it runs 4 more checks:

- each plugin of the folder draws its components.
- every class of a component starts with the id of its plugin.
- after a reconnection to the same sclang, the mains do not run again.
- after the stop and the start, the mains run again.

At the first answer of each new sclang, the page evaluates the `main.scd` of each plugin, so `calls` shows its `eval`.

The fake WebSocket gives the page no `lspPort`, so the page runs without a language client. The flows with `--real` below check the language server.

The screenshot goes to `$TMPDIR/sc-app-run/frontend.png`. `--out DIR` changes the folder.

For a flow of your own, pipe commands into `repl`:

```bash
node .claude/skills/run-sc-app/driver.mjs repl <<'EOF'
click-line 1 + 2
key Meta+Enter
calls
text .output
unreachable
text .status
shot repl.png
errors
EOF
```

- `calls` prints the requests that the page sent, such as `eval` with its code.
- `emit` plays the part of sclang: it delivers a message, such as a notification.
- `unreachable` delivers the notification that the bridge sends for a port of sclang where nothing listens.
- `close CODE` closes the fake WebSocket like the bridge. For example, the bridge closes a client with 4002 for the next client.
- `help` lists all the commands.
- `SC_APP_PLUGINS_DIR`, a plugins folder, gives the page its plugins. The driver serves it over HTTP with CORS, on a free port, as the bridge of the app does: the list of its plugins at `/plugins/`, and their files under it. Build the library of the example first, with `(cd plugins/example && npx sclang-rpc-bridge lib)`. Then link it into a plugins folder, with `mkdir -p "$TMPDIR/sc-app-run/plugins" && ln -sfn "$PWD/plugins/example/dist/lib" "$TMPDIR/sc-app-run/plugins/example"`, and set `SC_APP_PLUGINS_DIR="$TMPDIR/sc-app-run/plugins"`.
- If nothing listens on port 1420, the driver starts the Rsbuild dev server of the app there, and stops it at the end.
- If a dev server already listens on port 1420, the driver tests it. That server can serve another checkout, for example one where `npm run tauri dev` is running. To test your own checkout, run `SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.mjs smoke`, and the driver starts its own dev server on that port.

### Editor against the real sclang

```bash
npm run build:packages
(cd plugins/example && npx sclang-rpc-bridge dev < /dev/null > "$TMPDIR/sc-app-run/bridge.log" 2>&1 &)
SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.mjs repl --real <<'EOF'
sleep 8000
text .status
click-line 1 + 2
key Meta+Enter
sleep 800
eval document.querySelector('.output').textContent.trim().split('\n').slice(-1)[0]
key End
key Enter
type SinOsc.
sleep 2500
eval [...document.querySelectorAll('.suggest-widget .label-name')].slice(0, 4).map((name) => name.textContent).join(', ')
key Escape
key ArrowLeft
key ArrowLeft
key ArrowLeft
key Meta+K
key Meta+I
sleep 2500
eval document.querySelector('.monaco-hover-content')?.textContent.slice(0, 80)
EOF
pkill -f "sclang-rpc-bridge dev"
```

- `npm run build:packages` builds the CLI `sclang-rpc-bridge`, whose `bin` is in `dist`.
- `sclang-rpc-bridge dev` starts the bridge, then the dev server of the page of the plugin alone on 3001, which this flow does not use.
- When the page connects, the bridge starts sclang. It takes its configuration from `bridge` in `plugins/example/plugin.config.ts`: sclang on UDP 57120, the WebSocket on 57131. With `--real`, the page of the app connects to `ws://127.0.0.1:57131`. `SC_APP_RPC_PORT` changes that port, and `SCLANG` the path of sclang.
- The output shows `sclang started, pid N`, then the output of sclang. The status shows `sclang: starting…`, then `sclang 3.14.1 · UDP 57120`. The `eval` line after Cmd+Enter prints `-> 3`.
- `dev` writes its stdin to sclang, and stops at the end of a pipe. A job in the background of a script gets the stdin of the script, which ends with the script. So `< /dev/null` keeps `dev` running.
- The bridge opens the channel of the language server on 57132, from `bridge.lsp` of the configuration. `bridge.log` shows `lsp: waiting for sclang on 127.0.0.1:57132`, then `sclang connected the language server`.
- With `--real`, the driver gives the page `lspPort` 57132. `SC_APP_LSP_PORT` changes it.
- The completion after `SinOsc.` lists `ar, kr, buildSynthDef, buildSynthDef_`, and the hover starts with `SinOsc : PureUGen`.
- The page has no capability of the lenses or of the jumps to other files: no lens shows, and the context menu has no "Go to Definition".
- When the driver ends, its page closes. 5 s later, the bridge stops sclang, and `bridge.log` shows `sclang stopped: exited with code 0`. `pkill` stops `dev`, which stops sclang first.

### Plugin in the browser

The page of a plugin alone shows its components and the status of sclang, without the editor. The CLI serves it on port 3001, with the bridge, and the driver opens it. `dev` reads its stdin from a named pipe, so that code can reach sclang while the page runs:

```bash
npm run build:packages
R="$TMPDIR/sc-app-run"; mkdir -p "$R"
IN="$(mktemp -d)/dev.in"; mkfifo "$IN"
(sleep 3600 > "$IN" &)
(npm --prefix plugins/example run dev < "$IN" > "$R/plugin-dev.log" 2>&1 &)
for _ in $(seq 1 60); do grep -q ready "$R/plugin-dev.log" 2>/dev/null && break; sleep 0.5; done
(sleep 10; printf '"main.scd".load\f' > "$IN"; sleep 5; printf '~freq.set(220)\f' > "$IN"; sleep 3; printf '~freq = 220\f' > "$IN"; sleep 3; printf '"main.scd".load\f' > "$IN") &
SC_APP_PORT=3001 node .claude/skills/run-sc-app/driver.mjs repl --real <<'EOF'
sleep 6000
text [role=status]
text main
sleep 7000
text main
sleep 4000
text main
sleep 3000
text main
sleep 4000
text main
eval (location.reload(), 'reloaded')
sleep 6000
eval (() => { const i = document.querySelector('input[type=range]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '0.5'); i.dispatchEvent(new Event('input', { bubbles: true })); return i.value; })()
sleep 800
text main
EOF
pkill -f "sclang-rpc-bridge dev"; pkill -f "sleep 3600"
```

- When the page connects, the bridge starts sclang. The page alone takes the URL of its bridge from `bridge.port` in `plugins/example/plugin.config.ts`, which its build defines as `SCLANG_RPC_URL`. `SC_APP_RPC_PORT` does not change it.
- Code on the pipe reaches the stdin of sclang through `dev`, once sclang runs. Before that, the output shows `ERROR: sclang is not running: nothing reads its stdin`. Code ends with a form feed, `\f`, like the code that SC IDE sends. sclang runs it with `interpretPrintCmdLine`.
- The loop waits for the line `ready` of the dev server in `plugin-dev.log`. If nothing listens on port 3001 when the driver starts, the driver starts the dev server of the app there.
- At first, `text main` shows `freq–~freq is not a control bus`: no code of the plugin evaluates `main.scd`. The first command on the pipe evaluates it, as the developer does in the terminal of `dev`. sclang runs in `plugins/example`, where `"main.scd".load` finds the file. Once the server has booted, `text main` shows `freq440 Hz~freq drives the synth of main.scd`, and `text [role=status]` shows `sclang 3.14.1 · UDP 57120`.
- The synth of `main.scd` has an amplitude of 0, so the test makes no sound.
- The slider follows the bus. After `~freq.set(220)`, `text main` shows `freq220 Hz`. After `~freq = 220`, it shows `freq–~freq is not a control bus`, and the slider is disabled. `main.scd` on the pipe again brings the slider back at 440 Hz. The reload keeps sclang, and the page subscribes again.
- The timings of the pipe and of the driver are loose. To wait for a text instead, `eval` an async function that polls `document.querySelector('main').textContent`: the driver awaits a promise.
- On this page, the plugin writes its messages to the console. `errors` prints the errors among them.
- The `eval` line moves the slider to the middle, 632 Hz, which `~freq.getSynchronous` in sclang reports too.
- On macOS, the reader of a named pipe sees no end when its writer closes. So `pkill` stops `dev`, whose bridge stops sclang, which quits scsynth.

### Plugins in the page of the app, with the real sclang

The page of the app evaluates the `main.scd` of each plugin at the first answer of each new sclang. This flow shows it with the example, without the Tauri app:

```bash
npm run build:packages
R="$TMPDIR/sc-app-run"; mkdir -p "$R"
(cd plugins/example && npx sclang-rpc-bridge lib)
mkdir -p "$R/plugins" && ln -sfn "$PWD/plugins/example/dist/lib" "$R/plugins/example"
(cd plugins/example && npx sclang-rpc-bridge dev < /dev/null > "$R/bridge.log" 2>&1 &)
SC_APP_PLUGINS_DIR="$R/plugins" SC_APP_PORT=1430 \
  node .claude/skills/run-sc-app/driver.mjs repl --real <<'EOF'
sleep 9000
text .status
text [data-plugin]
click-line 1 + 2
key End
key Enter
type ~freq.set(220)
key Meta+Enter
sleep 1500
text [data-plugin]
eval (document.querySelector('.statusbar button').click(), 'stop')
sleep 4000
text .status
eval (document.querySelector('.statusbar button').click(), 'start')
sleep 9000
text [data-plugin]
EOF
pkill -f "sclang-rpc-bridge dev"
```

- The library of the example goes to `plugins/example/dist/lib`, and `$R/plugins/example` links to it. The driver serves `$R/plugins`. The bridge of `sclang-rpc-bridge dev` listens on 57131. With `--real`, the page of the app on 1430 connects to that bridge, which starts sclang.
- Nothing evaluates `main.scd` by hand. After the boot of the server, `text [data-plugin]` shows `freq440 Hz~freq drives the synth of main.scd`.
- The `type` line writes `~freq.set(220)` in the editor, and Cmd+Enter evaluates it. Then the slider shows `220 Hz`.
- The stop button gives `sclang stopped: exited with code 0`. The start button starts a new sclang, and the page evaluates the mains again: the slider shows `440 Hz`.
- The synth of `main.scd` has an amplitude of 0, so the test makes no sound.

### The built page with its server

`sclang-rpc-bridge build` gives the page alone in `dist/frontend`, and its server in `dist/server/index.mjs`: one bundle of the bridge, which serves the page on its port. This flow runs a copy of `dist`, in a folder without `node_modules`:

```bash
npm run build:packages
R="$TMPDIR/sc-app-run"; mkdir -p "$R"
(cd plugins/example && npx sclang-rpc-bridge build)
B="$(mktemp -d)"; cp -R plugins/example/dist/. "$B"
(cd plugins/example && node "$B/server/index.mjs" > "$R/server.log" 2>&1 &)
SC_APP_PORT=57131 node .claude/skills/run-sc-app/driver.mjs repl --real <<'EOF'
sleep 6000
text [role=status]
text main
EOF
pkill -f "$B/server/index.mjs"
```

- `server.log` shows `example: http://127.0.0.1:57131/, with the bridge to sclang at UDP 127.0.0.1:57120`. The driver opens that page, which starts sclang, and `server.log` shows `example: sclang started, pid N`.
- `text [role=status]` shows `sclang 3.14.1 · UDP 57120`. `text main` shows `freq–~freq is not a control bus`: the server reads no stdin, and nothing evaluates `main.scd`.
- The server takes its settings from `bridge` in `plugin.config.ts` at the build. sclang runs in the folder of the server process, here `plugins/example`.
- On SIGTERM, the server stops its bridge, which stops sclang.

### Real app

```bash
.claude/skills/run-sc-app/app.sh start
.claude/skills/run-sc-app/app.sh shot start.png
.claude/skills/run-sc-app/app.sh front
.claude/skills/run-sc-app/app.sh click 80 77
.claude/skills/run-sc-app/app.sh keys 'keystroke return using command down'
.claude/skills/run-sc-app/app.sh shot eval.png
.claude/skills/run-sc-app/app.sh close
```

- `start` runs `npm run tauri dev` in the background. Its `npm run dev:tauri` links `appdir/plugins/example` to the `dist/lib` of the example, and builds that library, then again at each change. The app reads its dev configuration in `appdir/`, starts the bridge, then opens the window. When the page of the window connects, the bridge starts sclang on the UDP port of the configuration. `start` waits for the window and the connection of the page, then 3 s more. The webview loads Monaco later, and nothing outside shows the end of that load. A click before then lands nowhere.
- The output of sclang goes to the output panel, and to `tauri-dev.log`, with the output of the app.
- If another sclang already listens on that UDP port, the status bar shows `sclang stopped: UDP port 57120 is busy: another sclang may be listening there`, with the button `Start sclang`.
- `click 80 77` clicks editor line 3, and the `keys` line sends Cmd+Enter.
- `move X Y` moves the mouse there, which starts a hover.
- `close` clicks the close button, and reports the exit of the app and of its sclang. At its exit, the app stops its bridge, which stops sclang. sclang quits scsynth before it exits.
- `stop` stops the app with SIGTERM, where Tauri runs no exit of its own. The stdin of sclang closes with the app, and sclang exits on its own. It also stops the watch build of the example. It needs no focus.
- Screenshots and `tauri-dev.log` go to `$SC_APP_OUT`. The default is `$TMPDIR/sc-app-run`.
- Read every screenshot. `shot` works while another app is in front. `click` and `keys` refuse to run unless sc-app is the frontmost app.

Coordinates are in points from the top-left corner of the window, title bar included:

- editor line N: y = 23 + 18·N
- start of the text: x = 80
- close button: (16, 16)

`keys` takes System Events statements:

| Statement | Effect |
| --- | --- |
| `keystroke "nil.foo"` | types text |
| `keystroke return using command down` | Cmd+Enter |
| `keystroke "." using command down` | Cmd+. |
| `key code 123 using command down` | moves to the start of the line |
| `key code 124 using {command down, shift down}` | selects to the end of the line |
| `keystroke "k" using command down`, then `keystroke "i" using command down` | hover at the cursor |
| `keystroke space using {command down, shift down}` | signature help |
| `key code 53` | Escape |

### The language server, with the real app

With the real app running, the driver connects the page of the app to the bridge of the app, which carries the channel of the language server:

```bash
.claude/skills/run-sc-app/app.sh start
SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.mjs repl --real <<'EOF'
sleep 6000
click-line 1 + 2
key End
key Enter
type SinOsc.
sleep 2500
eval [...document.querySelectorAll('.suggest-widget .label-name')].slice(0, 4).map((name) => name.textContent).join(', ')
key Escape
key ArrowLeft
key ArrowLeft
key ArrowLeft
key Meta+K
key Meta+I
sleep 2500
eval document.querySelector('.monaco-hover-content')?.textContent.slice(0, 80)
EOF
.claude/skills/run-sc-app/app.sh stop
```

- The completion after `SinOsc.` lists `ar, kr, buildSynthDef, buildSynthDef_`. The hover starts with `SinOsc : PureUGen`.
- `tauri-dev.log` shows `lsp: waiting for sclang on 127.0.0.1:57132, for the language server`, then `bridge: sclang connected the language server`.
- The page takes the bridge from the window of the app, which then shows that another window took the bridge. The page joins the sclang of the window. When the driver ends, no page remains, and the bridge stops sclang 5 s later.
- A line `thisProcess.recompile`, evaluated with Cmd+Enter, closes the connection. The log shows `the connection of the language server closed`, then `sclang connected the language server` again, and the hover works again.
- With `lsp.enabled` set to false in `appdir/config/config.json`, the log shows `lsp: off`, and the page gets no `lspPort`. With port 57132 held by another process, the log names the port, and the app runs without a language server.

## Run (human path)

```bash
npm run tauri dev
```

The page of the window starts sclang, and the status bar shows it once it answers. Its button stops sclang and starts it again. Closing the window stops the app, its bridge and its sclang.

For the example plugin in a browser, run this command, then open `http://localhost:3001`:

```bash
npm run dev:plugin
```

The page starts sclang. Type `"main.scd".load` in the terminal of `npm run dev:plugin`, then Ctrl+L and Enter. The terminal writes the line to the stdin of sclang, which runs the code at the form feed of Ctrl+L. It evaluates `plugins/example/main.scd`, which the slider needs. The app and this command use the same ports: run one or the other.

## Test

```bash
npm test
npm run test:sclang
cargo test --workspace
```

- `npm test` runs the unit tests of every workspace, of the app and of the example plugin. 44 tests of `packages/sclang-rpc` pass, such as the client, the codec, the transport, the states of the connection, the LSP session and the SclangService. 47 tests of `packages/sclang-rpc-bridge` pass, for the binding of the bridge, its start of sclang and its channel of the language server, its configuration, the CLI and its restart, the stdin of `dev`, the checks of `plugin.config.ts`, `pluginSclangRpc`, the library of a plugin, and its page with its server. 2 tests of the example plugin pass, for the scale of its slider. 22 tests of the app pass, such as the region rule of Cmd+Enter, the output of the stdio of sclang, the list of the plugins, the manifest of a library and the evaluation of the main of each plugin at each new sclang.
- `npm run test:sclang` runs the 43 tests that start the real sclang, 4 files at a time, in about 9 s. They call every method, and reach the language server through a TCP server of the test that plays the bridge, also beside another client of the LanguageServer quark. Then `tsc` checks every message they recorded against `packages/sclang-rpc/src/protocol.ts`, and the LSP responses against `vscode-languageserver-protocol`.
- `cargo test --workspace` runs 62 tests of `crates/bridge`: the OSC messages, the bridge with a fake sclang in UDP, the life of sclang with fake sclang scripts, the routes of its host, its files and its stop, the channel of the language server with a fake sclang in TCP, and the stdio of sclang. It also runs 15 tests of the app: the configuration, and the plugins folder with its routes.
- The tests with sclang need the RPC quark installed, and the language server tests need the LanguageServer quark.

## Gotchas

- Monaco uses EditContext in Chrome. If the CDP `keyDown` of a plain Enter carries `text: "\r"`, Enter inserts a line. A `rawKeyDown` without text does nothing.
- Monaco first draws only line 1, and draws the others after its first layout. If you read the lines when the first `.view-line` appears, you get one line. The driver waits until the count stops changing.
- React renders the state of a WebSocket message in a later task. A DOM read right after `emit` or `close` misses it, so both wait 50 ms.
- In headless Chrome, a script that assigns `scrollTop` fires no `scroll` event. Use a CDP `mouseWheel` event, as the smoke test does.
- Chrome asks for `/favicon.ico` and gets a 404, because `index.html` has no icon. WKWebView does not ask. The driver ignores this error.
- The fake WebSocket does not run sclang. For real results, use `--real`, the real app or `npm run test:sclang`.
- The fake WebSocket replaces only `ws://fake`. The dev server uses its own WebSocket for hot updates, and a fake one there breaks the page.
- An edit to `connection.ts`, `lsp.ts` or `editor/services.ts` reloads the whole page, because those modules decline hot updates. Before the reload, Rsbuild logs `HMR update failed, performing full reload` as a console error, which `errors` reports.
- A headless Chrome that a failed run leaves open keeps its page, and the page keeps connecting to the bridge. It then takes the bridge from the next client, which shows `another window took the bridge`. When the page fails, the driver kills Chrome. If the message comes back, look for processes with `sc-app-run/chrome-profile` in their command line.
- `app.sh front` failed while the Claude desktop app was in front, and worked while RustRover was in front. If macOS refuses, ask the user to click the sc-app window, or use only `shot`.
- On the first launch of one session, macOS reported the window as 990×676, and `screencapture -l` failed. System Events also saw no window. A relaunch fixed all three, and the window was 1100×750. On 2026-12-06, two relaunches did not fix it. Then `tauri-dev.log` is the check: `SuperCollider 3 server ready` after the start shows that the page loaded the example and evaluated its `main.scd`.
- WebKit does not paint a window that stays behind the windows of other apps. A screenshot of sc-app in the background can show an empty editor, or a white window, while the page works. Then the status bar and `tauri-dev.log` still show the state. Bring the window to the front only after you ask the user.
- The crash reports of sclang are `~/Library/Logs/DiagnosticReports/sclang-*.ips`. On 2026-12-07, once in about 10 starts, a new sclang printed `grey count error` many times, then crashed in its garbage collector. The status bar showed `sclang stopped: ended by signal 11`, and the start button started a new sclang.
- `sclang-rpc-bridge dev` stops at the end of its stdin when that stdin is a pipe, as the dev server of Rsbuild does. A job in the background of a script gets the stdin of the script, so give the job `< /dev/null`, or a named pipe.
- `front` takes the focus from the user. Keys that the user types in another app then land in the editor. Ask before you drive the window while the user works.
- A click posts no mouse move, so it starts no hover. Use `move`, or Cmd+K Cmd+I.
- Once, right after the switch to monaco-vscode-api, the first start showed a white window. A restart fixed it, and an empty Vite cache did not bring it back.

## Troubleshooting

- `could not create image from window`: the window is not really on screen. See the first-launch gotcha above. Run `stop`, then `start` again.
- `System Events got an error: Can’t get window 1 of process "sc-app"`: System Events does not always see the Tauri window. `app.sh` finds it through CoreGraphics in `window.js` instead.
- `sc-app is not frontmost`: run `app.sh front` first.
- `no editor line with text "..."`: the error lists the lines that are on screen. Monaco draws spaces as U+00A0, and the driver turns them back into spaces before it compares.
