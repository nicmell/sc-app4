---
name: run-sc-app
description: Build, run, test, screenshot and drive sc-app, the Tauri IDE for SuperCollider. Use it to start or run the app, or to take a screenshot of its window. Use it to click or type in its editor, and to check Cmd+Enter, Cmd+., completion or hover. Use it to run the tests, or to check a frontend, Rust or sclang bridge change in the running app.
---

sc-app is a Tauri 2 app for macOS: a React frontend with the Monaco editor of monaco-vscode-api, and a Rust core with a bridge from WebSocket to the UDP port of sclang. The app starts sclang as a child process on that port. Drive the app from the repo root in one of two ways:

- `node .claude/skills/run-sc-app/driver.mjs` runs the page of the app in headless Chrome, with a fake WebSocket to the bridge. With `--real`, it uses the real bridge and sclang. It never touches the desktop. Use it first for editor changes.
- `.claude/skills/run-sc-app/app.sh` launches the real app, which starts sclang, takes screenshots of the window, and sends clicks and keys. Clicks and keys bring sc-app to the front of the user's desktop.

The Rust core and the sclang bridge have their own tests. See [Test](#test).

## Prerequisites

You need macOS with:

- SuperCollider 3.14 in `/Applications/SuperCollider.app`
- the RPC quark installed in sclang: run `npm run quark:install` once. Without it, sclang never answers the bridge, and the status bar shows `sclang is not connected`.
- the LanguageServer quark, for completion and hover: `Quarks.install("LanguageServer")` in sclang. Without it the editor works without them.
- Google Chrome in `/Applications/Google Chrome.app`. `CHROME` overrides the path.
- Node 24, for the WebSocket built into `driver.mjs`
- npm 11 and stable Rust

For `app.sh`, the app that hosts the agent's terminal needs the Accessibility and Screen Recording permissions. On this machine that app is RustRover.

## Setup and build

```bash
npm install
npm run build
cd src-tauri && cargo build
```

## Run (agent path)

### Editor in headless Chrome

```bash
node .claude/skills/run-sc-app/driver.mjs smoke
```

The smoke test runs 19 checks. If they all pass, it exits with 0:

- Cmd+Enter on the cursor line, on a selection, on a block and inside a region without a selection
- no line inserted by Cmd+Enter, and the flash of the evaluated code
- a result and an error in the output panel
- Cmd+. without Quick Fix, and six token colors
- the texts of the status bar, `unreachable` from the bridge, and an evaluation that makes sclang ready again
- the scrolling of the output panel, and one WebSocket under StrictMode

With `SC_APP_PLUGINS`, it runs 2 more checks: each plugin of the catalog draws its parcel, and every class of a parcel starts with the name of its plugin.

The fake WebSocket answers `lsp.available` with `false`, so the page runs without a language client. To check the language server, use `--real` or the real app.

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
- `SC_APP_PLUGINS`, a JSON array such as `[{"id":"example","remote":"sc_app_example","manifest":"http://localhost:3001/mf-manifest.json"}]`, becomes the catalog of plugins of the page, as the Tauri app sets it. Start the dev server of the plugin first, with `npm --prefix plugins/example run dev`.
- If nothing listens on port 1420, the driver starts the Rsbuild dev server of the app there, and stops it at the end.
- If a dev server already listens on port 1420, the driver tests it. That server can serve another checkout, for example one where `npm run tauri dev` is running. To test your own checkout, run `SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.mjs smoke`, and the driver starts its own dev server on that port.

### Editor against the real sclang

```bash
npm run build:packages
(cd plugins/example && npx sclang-rpc-bridge bridge > "$TMPDIR/sc-app-run/bridge.log" 2>&1 &)
(sleep 3600 | (cd plugins/example && npx sclang-rpc-bridge sclang) > "$TMPDIR/sc-app-run/sclang.log" 2>&1 &)
SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.mjs repl --real <<'EOF'
sleep 1500
text .status
click-line 1 + 2
key Meta+Enter
sleep 800
text .output
EOF
pkill -f "sclang-rpc-bridge bridge"; pkill -f "sclang -i rpc"; pkill -f "sleep 3600"
```

- `npm run build:packages` builds the CLI `sclang-rpc-bridge`, whose `bin` is in `dist`.
- The bridge and sclang take their configuration from `plugins/example/rsbuild.config.ts`: sclang on UDP 57120, the WebSocket on 57131. With `--real`, the page connects to `ws://127.0.0.1:57131`. `SC_APP_WS_PORT` changes that port.
- When its stdin closes, sclang exits. `sleep 3600 |` keeps that stdin open.
- To restart sclang, kill it and run its command again. The next evaluation makes the status ready again, and the page starts a new language client.
- For the hover at the cursor, send `key Meta+K`, then `key Meta+I`.

### Plugin in the browser

The page of a plugin alone shows its components and the status of sclang, without the editor. The CLI serves it on port 3001, with the bridge, and the driver opens it:

```bash
npm run build:packages
((printf 's.options.numOutputBusChannels = 0;\f'; sleep 3600) | (cd plugins/example && npx sclang-rpc-bridge sclang) > "$TMPDIR/sc-app-run/sclang.log" 2>&1 &)
(npm --prefix plugins/example run dev > "$TMPDIR/sc-app-run/plugin-dev.log" 2>&1 &)
SC_APP_PORT=3001 node .claude/skills/run-sc-app/driver.mjs repl --real <<'EOF'
sleep 4000
text [role=status]
text main
eval (() => { const i = document.querySelector('input[type=range]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '0.5'); i.dispatchEvent(new Event('input', { bubbles: true })); return i.value; })()
sleep 800
text main
EOF
pkill -f "sclang-rpc-bridge dev"; pkill -f "sleep 3600"
```

- The first line on the stdin of sclang gives it a server without outputs, so the test makes no sound. Without it, `main.scd` plays a sine at 440 Hz.
- Before the driver starts, wait for the line `ready` of the dev server in `plugin-dev.log`. If nothing listens on port 3001, the driver starts the dev server of the app there.
- `bootstrap.tsx` of the plugin calls `activate`, which evaluates `main.scd` when sclang answers. Once the server has booted, `text main` shows `freq440 Hz~freq drives the synth of main.scd`, and `text [role=status]` shows `sclang 3.14.1 · UDP 57120`.
- On this page, the plugin writes its messages to the console. `errors` prints the errors among them.
- The `eval` line moves the slider to the middle, 632 Hz, which `~freq.getSynchronous` in sclang reports too.
- The dev server stops with its bridge on SIGTERM. sclang exits, and quits scsynth, when its stdin closes.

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

- `start` runs `npm run tauri dev` in the background. The app reads its dev configuration in `appdir/`, starts sclang on the UDP port of the configuration, then the bridge. `start` waits for the window and the connection of the page, then 3 s more. The webview loads Monaco later, and nothing outside shows the end of that load. A click before then lands nowhere.
- The output of sclang goes to `tauri-dev.log`, with the output of the app.
- If another sclang already listens on that UDP port, the app starts neither sclang nor the bridge, and the status bar shows `UDP port 57120 is busy`.
- `click 80 77` clicks editor line 3, and the `keys` line sends Cmd+Enter.
- `move X Y` moves the mouse there, which starts a hover.
- `close` clicks the close button, and reports the exit of the app and of its sclang. sclang quits scsynth before it exits.
- `stop` stops the app with SIGTERM. The stdin of sclang closes with the app, and sclang exits on its own. It needs no focus.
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

## Run (human path)

```bash
npm run tauri dev
```

The app starts sclang, and the status bar shows it once it answers. Closing the window stops the app and its sclang.

For the example plugin in a browser, run each command in its own terminal, then open `http://localhost:3001`:

```bash
npm run sclang
npm run dev:plugin
```

The app and these commands use the same ports: run one or the other.

## Test

```bash
npm test
npm run test:sclang
cd src-tauri && cargo test
```

- `npm test` runs the unit tests of every workspace, of the app and of the example plugin. 31 tests of `packages/sclang-rpc` pass, such as the client, the codec, the LSP session and the SclangService. 16 tests of `packages/sclang-rpc-bridge` pass, for the bridge, its configuration and the CLI. 4 tests of `packages/sclang-rpc-plugin` pass, for its Rsbuild plugins and `definePlugin`. 2 tests of the example plugin pass, for the scale of its slider. 12 tests of the app pass, such as the region rule of Cmd+Enter.
- `npm run test:sclang` runs the 36 tests that start the real sclang, 4 files at a time, in about 9 s. They call every method and the language server. Then `tsc` checks every message they recorded against `packages/sclang-rpc/src/protocol.ts`, and the LSP responses against `vscode-languageserver-protocol`.
- `cargo test` runs the tests of the configuration, of sclang as a child process with a fake sclang script, and of the bridge with a fake sclang in UDP: 13 pass.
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
- On the first launch of one session, macOS reported the window as 990×676, and `screencapture -l` failed. System Events also saw no window. A relaunch fixed all three, and the window was 1100×750.
- WebKit does not paint a window that stays behind the windows of other apps. A screenshot of sc-app in the background can show an empty editor, or a white window, while the page works. Then the status bar and `tauri-dev.log` still show the state. Bring the window to the front only after you ask the user.
- The crash reports of sclang are `~/Library/Logs/DiagnosticReports/sclang-*.ips`.
- `front` takes the focus from the user. Keys that the user types in another app then land in the editor. Ask before you drive the window while the user works.
- A click posts no mouse move, so it starts no hover. Use `move`, or Cmd+K Cmd+I.
- Once, right after the switch to monaco-vscode-api, the first start showed a white window. A restart fixed it, and an empty Vite cache did not bring it back.

## Troubleshooting

- `could not create image from window`: the window is not really on screen. See the first-launch gotcha above. Run `stop`, then `start` again.
- `System Events got an error: Can’t get window 1 of process "sc-app"`: System Events does not always see the Tauri window. `app.sh` finds it through CoreGraphics in `window.js` instead.
- `sc-app is not frontmost`: run `app.sh front` first.
- `no editor line with text "..."`: the error lists the lines that are on screen. Monaco draws spaces as U+00A0, and the driver turns them back into spaces before it compares.
