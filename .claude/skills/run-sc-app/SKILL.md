---
name: run-sc-app
description: Build, run, test, screenshot and drive sc-app, the Tauri IDE for SuperCollider. Use it to start or run the app, or to take a screenshot of its window. Use it to click or type in its editor, and to check Cmd+Enter, Cmd+., completion or hover. Use it to run the tests, or to check a frontend, Rust or sclang bridge change in the running app.
---

sc-app is a Tauri 2 app for macOS: a React frontend with the Monaco editor of monaco-vscode-api, and a Rust core with a bridge from WebSocket to the UDP port of sclang. The app starts sclang as a child process on that port. Drive the app from the repo root in one of two ways:

- `node .claude/skills/run-sc-app/driver.ts` runs the page of the app in headless Chrome, with a fake WebSocket to the bridge. With `--real`, it uses the real bridge and sclang. It never touches the desktop. Use it first for editor changes.
- `.claude/skills/run-sc-app/app.sh` launches the real app, which starts sclang, takes screenshots of the window, and sends clicks and keys. Clicks and keys bring sc-app to the front of the user's desktop.

The Rust core and the sclang bridge have their own tests. See [Test](#test).

## Prerequisites

You need macOS with:

- SuperCollider 3.14 in `/Applications/SuperCollider.app`, with `sclang` on the `PATH`: the folder `Contents/MacOS` of the app, or a script that runs its `sclang`. `SCLANG` overrides it. The app runs the `sclangPath` of its configuration.
- the RPC quark installed in sclang: run `yarn quark:install` once. Without it, sclang never answers the bridge, and the status bar shows `sclang is not connected`.
- the LanguageServer quark, for completion and hover: `Quarks.install("LanguageServer")` in SC IDE. Without it the editor works without them. In a sclang with `--include-path`, such as the app's or `yarn sclang`, `Quarks.install` also stores the folders of the plugins in `sclang_conf.yaml`.
- Google Chrome in `/Applications/Google Chrome.app`. `CHROME` overrides the path.
- Node 24, for the WebSocket built into `driver.ts`, with Corepack, which runs the Yarn of `packageManager`
- stable Rust

For `app.sh`, the app that hosts the agent's terminal needs the Accessibility and Screen Recording permissions. On this machine that app is RustRover.

## Setup and build

```bash
yarn install
yarn plugins:install
yarn build
cd src-tauri && cargo build
```

## Run (agent path)

### Editor in headless Chrome

```bash
node .claude/skills/run-sc-app/driver.ts smoke
```

The smoke test runs 27 checks. If they all pass, it exits with 0:

- Cmd+Enter on the cursor line, on part of a line, and inside a region without a selection
- no line inserted by Cmd+Enter, and the flash of the evaluated code
- a result and an error in the output panel
- Cmd+. without Quick Fix, and six token colors
- the texts of the status bar, its LED that changes its color when sclang is gone, `unreachable` from the bridge, and the status ready again once sclang answers
- the scrolling of the output panel and its Clear button: it follows new text after a Clear, and keeps its end when its panel gets shorter
- one WebSocket under StrictMode
- a drag on the handle between the editor and the plugin panel, which resizes the editor
- the theme of the editor, GitHub Dark or GitHub Light, which follows the color scheme of the system
- the styles of the window that the reset of `ui-components` changes, and `App.css` gives back
- the edit mode of the panel: a drag from the palette to the canvas adds a node, and a drop on a Grid inside a Section lands in the Grid, not in the Section. The smoke then goes back to the run mode, and the new nodes stay until the page closes.

With `SC_APP_PLUGINS_DIR`, it runs 3 more checks: each plugin of the folder draws its components, and every class of a component starts with the id of its plugin. In the edit mode, the point at the center of each widget hits the frame of the widget, not the widget, with `document.elementFromPoint`. A press proves nothing there: under the fake sclang, the controls are disabled in both modes. Both checks look at the nodes of the widgets in the panel, `[data-widget*="/"]`. The type of such a node is `<plugin id>/<widget id>`. The first check does not count an alert of the app in such a node. The second check takes the id of the plugin from the type of the node that holds each class. It skips the `[data-slot]` elements inside a widget, and what they hold: they belong to the controls of `ui-components`, whose classes the plugins share. The plugin panel is a `[data-slot]` element too, so the check cannot skip every element inside a `[data-slot]`.

The fake WebSocket answers `lsp.available` with `false`, so the page runs without a language client. To check the language server, use `--real` or the real app. It answers `displays.scope` with null, as any method that it does not know, so the alert of the scope shows `cannot scope: the answer null is not a scope`. After `unreachable`, it answers nothing until the next `eval`, like a sclang that starts again. So the status bar stays at `sclang is not connected` until then.

The screenshot goes to `$TMPDIR/sc-app-run/frontend.png`. `--out DIR` changes the folder.

For a flow of your own, pipe commands into `repl`:

```bash
node .claude/skills/run-sc-app/driver.ts repl <<'EOF'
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
- `scheme light` and `scheme dark` emulate the color scheme of the system, `prefers-color-scheme`, and `scheme` alone gives the page the scheme of the system again. The page of the app, the page of a plugin alone and the demo of `ui-components` follow it.
- `wheel X Y DELTA` turns the wheel at a point of the page, and `wheel X Y DELTA Meta` or `Ctrl` holds a key. Chromium sends a trackpad pinch as a wheel with `Ctrl`.
- `drag X1 Y1 X2 Y2` presses the left button at a point, moves to the other in 10 steps, holds the button for 150 ms, and releases it. A `drag` with one point twice is a click at that point.
- `help` lists all the commands.
- `SC_APP_PLUGINS_DIR`, a plugins folder, gives the page its plugins. The driver serves it over HTTP with CORS, on a free port, as the bridge of the app does: the list of its plugins at `/plugins/`, and their files under it. Build the libraries of the plugins first, with `yarn build:packages && node scripts/plugins.ts run lib`. Then link each one into a plugins folder, with `mkdir -p "$TMPDIR/sc-app-run/plugins" && for p in controls displays template; do ln -sfn "$PWD/plugins/$p/dist/lib" "$TMPDIR/sc-app-run/plugins/$p"; done`, and set `SC_APP_PLUGINS_DIR="$TMPDIR/sc-app-run/plugins"`.
- If nothing listens on port 1420, the driver starts the Rsbuild dev server of the app there, and stops it at the end.
- If a dev server already listens on port 1420, the driver tests it. That server can serve another checkout, for example one where `yarn tauri dev` is running. To test your own checkout, run `SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.ts smoke`, and the driver starts its own dev server on that port.

### The layout editor in headless Chrome

The header of the plugin panel switches between the run mode and the edit mode, with the buttons Run and Edit of `[aria-label=Mode]`. This flow opens the edit mode, adds a Section, puts a Grid inside it, selects the Grid, and deletes it:

```bash
SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.ts repl <<'EOF'
eval ([...document.querySelectorAll('[aria-label=Mode] button')].find((button) => button.textContent === 'Edit').click(), 'edit')
sleep 300
eval JSON.stringify([...document.querySelectorAll('[data-slot=palette-item]')].map((item) => { const box = item.getBoundingClientRect(); return [item.textContent, Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)]; }))
drag 650 194 925 100
sleep 300
eval JSON.stringify([...document.querySelectorAll('[data-zone]')].map((zone) => { const box = zone.getBoundingClientRect(); return [zone.closest('[data-node]')?.dataset.widget ?? 'root', Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)]; }))
drag 650 122 925 120
sleep 300
eval [...document.querySelectorAll('[data-node]')].map((node) => node.dataset.widget).join(' ')
drag 925 130 925 130
text [data-slot=selection-frame-tag]
key Backspace
sleep 200
eval [...document.querySelectorAll('[data-node]')].map((node) => node.dataset.widget).join(' ')
shot layout-editor.png
EOF
```

- The first `eval` clicks Edit: the driver has no click on an element. The second prints the center of each item of the palette. Without plugins, in the window of the driver, they are `[["Grid",650,122],["Flex",650,158],["Section",650,194]]`.
- The first `drag` takes the Section to the zone of the root. The next `eval` prints the center of each zone, with the type of the node that holds it: `[["root",925,350],["Section",925,120]]`. The second `drag` takes a Grid into the zone of the Section, and the tree is then `Section Grid`.
- The third `drag` presses the frame of the Grid without a move, and selects the Grid. Its tag shows `GridDelete`: its title and its Delete button. The press also opens the Configure tab, with the fields of the Grid. `key Backspace` deletes it, and the tree is `Section` again.
- A node renders in `[data-node]`, with its type in `data-widget`. A zone is a `[data-zone]` element, and a frame is `[data-slot=selection-frame]`. The content of the frame of a widget is `[inert]`. The tabs Palette and Configure are `[role=tab]` elements, which an `eval` clicks. A press on a frame opens the Configure tab, so a drag from the palette after a selection needs a click on Palette first.
- In the Configure tab, a field is a `[data-slot=field]` element, and its label names its control. To set a number, a `drag` with one point twice clicks into its input, `key Backspace` empties it, and `type 4` writes 4. While the input is empty, the field keeps its last value.
- A `drag` holds the button for 150 ms before the release. On the trigger of a Select, the release picks the item under the pointer, and the list closes. To open a Select, an `eval` gives its trigger the focus, and `key ArrowDown` opens it.
- Outside Tauri the page saves no `layout.json`, so a reload gives the default layout again.

### Editor against the real sclang

```bash
yarn build:packages
mkdir -p "$TMPDIR/sc-app-run"
(yarn workspace sclang-rpc-bridge dev > "$TMPDIR/sc-app-run/bridge.log" 2>&1 &)
(sleep 3600 | yarn sclang controls > "$TMPDIR/sc-app-run/sclang.log" 2>&1 &)
SC_APP_PORT=1430 node .claude/skills/run-sc-app/driver.ts repl --real <<'EOF'
sleep 1500
text .status
click-line 1 + 2
key Meta+Enter
sleep 800
text .output
EOF
pkill -f "src/bridge/server.ts"; pkill -f "sclang -i rpc"; pkill -f "sleep 3600"
```

- `yarn workspace sclang-rpc-bridge dev` runs the bridge alone from its sources. `yarn sclang controls` starts sclang in `plugins/controls` with `sclang-rpc-cli sclang`, which runs from `dist`, so the flow builds the packages first. `controls` has no sclang code, so nothing boots the server.
- The bridge and sclang take their defaults: sclang on UDP 57120, the WebSocket on 57131. With `--real`, the page of the app connects to `ws://127.0.0.1:57131`. `SC_APP_WS_PORT` changes that port.
- When its stdin closes, sclang exits. `sleep 3600 |` keeps that stdin open.
- To restart sclang, kill it and run its command again. The next evaluation makes the status ready again, and the page starts a new language client.
- For the hover at the cursor, send `key Meta+K`, then `key Meta+I`.

### The region of the sine

The widgets of `controls` need a sound to follow. The last region of the first text of the editor plays one: it boots the server, puts three control busses in `~freq`, `~pan` and `~gate`, and plays a sine that reads them. The flows below start sclang with the test server of `plugins/controls/test/fixtures`, on the port `$SERVER`. Before the region runs, they boot that server and read the command line of scsynth:

```bash
REGION="$(node -e 'const s = require("fs").readFileSync("src/editor/document.ts", "utf8").split("const INITIAL_CODE = `")[1].split("`;")[0].replaceAll("\\\\", "\\"); process.stdout.write(s.slice(s.lastIndexOf("\n(\n") + 1))')"
printf 's.boot\f' > "$IN"
for _ in $(seq 1 120); do pgrep -f "scsynth -u $SERVER " > /dev/null && break; sleep 0.5; done
ARGS="$(ps -o args= -p "$(pgrep -f "scsynth -u $SERVER ")")"
[[ "$ARGS" == *" -i 0 "* && "$ARGS" == *" -o 0 "* ]] || { printf 's.quit\f' > "$IN"; echo "scsynth: $ARGS: stop the flow"; exit 1; }
printf '%s\f' "$REGION" > "$IN"
```

- `REGION` takes the region from `INITIAL_CODE` of `src/editor/document.ts`, so the flows run the code of the editor.
- `s.waitForBoot` in the region boots a server that does not run. So the flow boots the server first, and checks scsynth before the region runs. If scsynth has inputs or outputs, the flow quits the server before any sound, and stops.
- `pgrep` finds scsynth. A `ps | grep "scsynth -u ..."` also finds the `grep` itself, whose arguments hold the same text: on 2026-12-11, the wait then ended before scsynth started.
- Never send the region to a sclang without the test server: the default server takes the outputs of the `startup.scd` of the user, and the sine plays aloud.

### Plugin in the browser

The page of a plugin alone shows its components and the status of sclang, without the editor. This flow opens the page of `controls`. `sclang-rpc-cli dev` serves it on port 3001, with the bridge of `pluginBridge`, and the driver opens it. sclang reads its stdin from a named pipe, so that code can reach it while the page runs:

```bash
yarn build:packages
R="$TMPDIR/sc-app-run"; mkdir -p "$R"
IN="$(mktemp -d)/sclang.in"; mkfifo "$IN"
(sleep 3600 > "$IN" &)
SERVER=57150
(SC_APP_TEST_SERVER_PORT=$SERVER yarn --cwd plugins/controls sclang --include-path "$PWD/plugins/controls/test/fixtures" < "$IN" > "$R/sclang.log" 2>&1 &)
# Here, the lines of "The region of the sine".
(yarn --cwd plugins/controls dev > "$R/plugin-dev.log" 2>&1 &)
for _ in $(seq 1 60); do grep -q ready "$R/plugin-dev.log" 2>/dev/null && break; sleep 0.5; done
(sleep 10; printf '~freq.set(220)\f' > "$IN"; sleep 3; printf '~kept = ~freq; ~freq = 330\f' > "$IN"; sleep 3; printf '~freq = ~kept\f' > "$IN") &
SC_APP_PORT=3001 node .claude/skills/run-sc-app/driver.ts repl --real <<'EOF'
sleep 6000
text [role=status]
text main
sleep 5500
text main
sleep 3000
text main
sleep 3000
text main
eval (location.reload(), 'reloaded')
sleep 6000
eval (document.querySelector('input[aria-label=pan]').focus(), document.activeElement.ariaLabel)
key Home
eval (document.querySelector('[role=switch][aria-label=gate]').click(), 'flipped')
eval (document.querySelector('input[aria-label=freq]').focus(), document.activeElement.ariaLabel)
key End
sleep 800
text main
EOF
(printf '[~freq.getSynchronous, ~pan.getSynchronous, ~gate.getSynchronous].postln\f' > "$IN" &); sleep 1; grep '^\[' "$R/sclang.log" | tail -1
(printf '0.exit\f' > "$IN" &); sleep 2; pkill -f "bin/sclang-rpc-cli.js dev"; pkill -f "sleep 3600"
```

- `yarn --cwd plugins/controls sclang` starts sclang on the port of `bridge.config.json`, and the flow adds the folder `test/fixtures` of `controls`. Give that folder as an absolute path: sclang does not find a relative one. With `SC_APP_TEST_SERVER_PORT`, the class `ControlsTestServer` of the fixtures gives sclang a server on that port without outputs, so the test makes no sound. With no outputs, the boot posts an error of `Volume`, `an In: numChannels must be a nonzero positive integer`, which does not concern the test.
- Code on the pipe ends with a form feed, `\f`, like the code that SC IDE sends. sclang runs it with `interpretPrintCmdLine`.
- The page alone takes the URL of its bridge from the `wsPort` of `plugins/controls/bridge.config.json`, which `pluginBridge` puts in `SCLANG_RPC_URL`. `SC_APP_WS_PORT` does not change it.
- The loop waits for the line `ready` of the dev server in `plugin-dev.log`. If nothing listens on port 3001 when the driver starts, the driver starts the dev server of the app there.
- The page alone renders three widgets. The fader follows `freq` from 20 to 20000 Hz, on an exponential scale. The knob follows `pan` from -1 to 1, and the rocker switch follows `gate`. A control without a label shows the name of its variable. After the region, `text main` shows `440 Hzfreq0panIOgate`. `text [role=status]` shows `sclang 3.14.1 · UDP 57120`.
- The fader follows the bus. After `~freq.set(220)`, `text main` starts with `220 Hzfreq`. After `~freq = 330`, the variable holds a number, and the fader shows `330 Hz`, while the synth still reads the bus at 220. `~freq = ~kept` on the pipe gives the bus back to the fader, at 220 Hz. After the reload, the page subscribes again. The knob and the switch follow `~pan` and `~gate` in the same way.
- The timings of the pipe and of the driver are loose. To wait for a text instead, `eval` an async function that polls `document.querySelector('main').textContent`: the driver awaits a promise.
- On this page, the plugin writes its messages to the console. `errors` prints the errors among them.
- Give the code to `printf` as an argument of `%s`, as in `printf '%s\f' "$CODE"`. In the format of `printf`, `\c` ends the output, so a symbol such as `\cycle` cuts the code, and sclang waits for the rest.
- The controls of `ui-components` hold a native input: `input[aria-label=freq]` and `input[aria-label=pan]` are the inputs of the fader and the knob. A value set on the input does not move them, so the flow focuses each input and sends a key. Home and End go to the ends of the travel. The switch flips on a click. The driver sends no Space.
- After the last lines, `text main` starts with `20000 Hzfreq-1pan`. sclang then posts `[20000.0, -1.0, 0.0]`: the switch closed the gate, which was open.
- The dev server stops with its bridge on SIGTERM. With the pipe as its stdin, sclang does not exit when the pipe closes, so `0.exit` stops it, and sclang quits scsynth.

### Plugins in the page of the app, with the real sclang

Outside Tauri, the page of the app starts no sclang: `yarn --cwd plugins/controls sclang` starts it, with the include path of `displays`. This flow shows the plugins in the page of the app, without the Tauri app. It evaluates the last region of the editor, then binds the fader to `~freq` in the inspector:

```bash
yarn build:packages
R="$TMPDIR/sc-app-run"; mkdir -p "$R"
node scripts/plugins.ts run lib
mkdir -p "$R/plugins" && for p in controls displays template; do ln -sfn "$PWD/plugins/$p/dist/lib" "$R/plugins/$p"; done
IN="$(mktemp -d)/sclang.in"; mkfifo "$IN"
(sleep 3600 > "$IN" &)
SERVER=57150
(SC_APP_TEST_SERVER_PORT=$SERVER yarn --cwd plugins/controls sclang --include-path "$PWD/plugins/displays/sclang" --include-path "$PWD/plugins/controls/test/fixtures" < "$IN" > "$R/sclang.log" 2>&1 &)
(yarn workspace sclang-rpc-bridge dev > "$R/bridge.log" 2>&1 &)
# Here, the lines of "The region of the sine", without the last one: the editor evaluates the region.
(sleep 40; printf '~freq.set(220)\f' > "$IN") &
SC_APP_PLUGINS_DIR="$R/plugins" SC_APP_PORT=1430 \
  node .claude/skills/run-sc-app/driver.ts repl --real <<'EOF'
sleep 6000
text .status
text [data-widget*="/"]
click-line s.waitForBoot {
key Meta+Enter
sleep 2500
text .output
eval ([...document.querySelectorAll('[aria-label=Mode] button')].find((button) => button.textContent === 'Edit').click(), 'edit')
sleep 400
drag 925 243 925 243
sleep 400
text [data-slot=selection-frame-tag]
drag 650 217 650 217
type freq
sleep 600
eval (window.field = (name) => [...document.querySelectorAll('[data-slot=field]')].find((field) => field.querySelector('label')?.textContent === name), 'field')
eval (field('minval').querySelector('input').focus(), document.activeElement.id)
type 20
eval (field('maxval').querySelector('input').focus(), document.activeElement.id)
type 20000
eval (field('units').querySelector('input').focus(), document.activeElement.id)
type Hz
eval (field('warp').querySelector('button').focus(), document.activeElement.textContent)
key ArrowDown
sleep 400
key ArrowDown
key Enter
sleep 400
eval field('warp').querySelector('button').textContent
eval ([...document.querySelectorAll('[aria-label=Mode] button')].find((button) => button.textContent === 'Run').click(), 'run')
sleep 600
text [data-widget="controls/fader"]
eval (async () => { for (let tries = 0; tries < 150; tries++) { const text = document.querySelector('[data-widget="controls/fader"]').textContent; if (text.startsWith('220')) return text; await new Promise((resolve) => setTimeout(resolve, 200)); } return 'no 220'; })()
eval document.querySelector('[data-widget="controls/fader"] input[aria-label=freq]').value
EOF
printf '0.exit\f' > "$IN"; pkill -f "src/bridge/server.ts"; pkill -f "sleep 3600"
```

- The library of each plugin goes to its `dist/lib`, and `$R/plugins/<id>` links to it. The driver serves `$R/plugins`. The bridge alone listens on 57131. With `--real`, the page of the app on 1430 connects to that bridge.
- Without a `layout.json`, the panel shows the knob, the fader and the rocker switch of `controls`. The scope of `displays` and the widget of `template` follow them. Outside Tauri the page reads no `layout.json`. The default props of a control name no variable, so each control shows `–no variable`.
- `click-line s.waitForBoot {` puts the cursor in the last region, and Cmd+Enter evaluates the region. The output shows `-> controlsTest`, the name of the test server. `click-line` trims its text, so it cannot click an indented line.
- In the window of the driver, the center of the frame of the fader is at (925, 243). The center of the frame of the knob is at (925, 122). The `drag` without a move selects the fader: its tag shows `FaderDelete`, and the Configure tab opens. The input of the field `variable` has its center at (650, 217). An `eval` like the one of the flow of the layout editor gives these centers.
- The `type freq` line writes the name of the variable: the field takes each key. The `eval` lines give the focus to the other inputs, so the list of the suggestions of the variable takes no click. `ArrowDown` opens the select of `warp`, and `ArrowDown` and `Enter` pick `exp`.
- After the switch to Run, `text [data-widget="controls/fader"]` shows `440 Hzfreq`, and the input of the fader holds its position, `0.447`. After `~freq.set(220)` on the pipe, the fader shows `220 Hzfreq`, at `0.347`.
- To bind a knob to a plain number, send `~cutoff = 800` on the pipe. Then select the knob, and give it `cutoff`, 20, 20000 and `exp` in the same way. On 2026-12-11, it showed `800cutoff`, at `0.534`. Ten `key ArrowUp` lines on `input[aria-label=cutoff]` took it to `0.544`, and `~cutoff.postln` on the pipe posted `857.09704079488`, the value of `20 * 1000 ** 0.544`. The driver has no Page Up key.
- Without `minval` and `maxval`, a control takes the spec of sclang. On 2026-12-11, the fader on `freq` with empty fields read `440 Hzfreq`, at `0.447`: the range and the units of `\freq.asSpec`. The knob on `~cutoff = 800` read `800cutoff`, at `0.5`, the guess of `Spec.guess`, which gives no units. Home and End on its input put 40.0 and 16000.0 in `~cutoff`. After End, a switch to Edit and back to Run mounted the knob again, and it still read `16000cutoff`, at `1`: the page keeps the first guess.
- The fixtures give sclang a server without outputs, as in the flows above.
- The bars of the scope are `[data-slot=zoom-bar]`, with `data-orientation` horizontal for time and vertical for the levels. `wheel X Y -100 Meta` zooms time over the view, and the levels over their bar. A `drag` along a bar puts the end of its thumb under the pointer. The toggles of the rate and the style are the buttons of `[aria-label=rate]` and `[aria-label=style]`, which an `eval` clicks. The driver has no click at a point.
- To read the settings that sclang keeps for the scopes, send `DisplaysScope.all.values.collect { |s| [s.cycle, s.bus.rate, s.bus.index] }.postln` on the pipe. A page that the driver closes leaves its scope there, because headless Chrome closes without the cleanup of the widget.
- A hover of the language server shows past the editor, over the plugin panel. To check it, show the hover of `SinOsc` with `key Meta+K` and `key Meta+I`, then `eval` `document.elementFromPoint` at a point of the hover past the right edge of `.monaco-editor`: it gives an element inside `.monaco-hover`.
- The scope of `displays` draws the sine of the region. To read its canvas, `eval` a function that finds the rows of `[data-widget="displays/scope"] canvas` with a lit pixel. The test server has no outputs, so the scope shows one channel. On 2026-12-10, the sine took 17 rows of 212, at 0.07 after `Pan2`. A silent bus takes 1 row. Exact colors fail as a check, because the edges of a thin wave are anti-aliased.
- If another process holds the ports of the flow, such as a `sclang-rpc-cli dev` or the sclang of an IDE, move the flow to free ports. Start sclang with `SCLANG_RPC_PORT=P SC_APP_TEST_SERVER_PORT=$SERVER sclang -i rpc -u P --include-path "$PWD/plugins/displays/sclang" --include-path "$PWD/plugins/controls/test/fixtures"`, and the bridge with `yarn workspace sclang-rpc-bridge dev --ws-port W --sclang 127.0.0.1:P`. Give the driver `SC_APP_WS_PORT=W`. The server then runs on port `$SERVER`, apart from the scsynth on 57110.

### The built page

`sclang-rpc-cli build` gives the page alone in `dist/frontend`. `rsbuild preview` serves it on port 3001, and the bridge alone runs next to it:

```bash
yarn build:packages
R="$TMPDIR/sc-app-run"; mkdir -p "$R"
yarn --cwd plugins/controls build
IN="$(mktemp -d)/sclang.in"; mkfifo "$IN"
(sleep 3600 > "$IN" &)
SERVER=57150
(SC_APP_TEST_SERVER_PORT=$SERVER yarn --cwd plugins/controls sclang --include-path "$PWD/plugins/controls/test/fixtures" < "$IN" > "$R/sclang.log" 2>&1 &)
# Here, the lines of "The region of the sine".
(yarn workspace sclang-rpc-bridge dev > "$R/bridge.log" 2>&1 &)
(cd plugins/controls && yarn rsbuild preview > "$R/preview.log" 2>&1 &)
for _ in $(seq 1 60); do grep -q Local: "$R/preview.log" 2>/dev/null && break; sleep 0.5; done
(sleep 10; printf '~freq.set(220)\f' > "$IN") &
SC_APP_PORT=3001 node .claude/skills/run-sc-app/driver.ts repl --real <<'EOF'
sleep 6000
text [role=status]
text main
sleep 5000
text main
EOF
printf '0.exit\f' > "$IN"; pkill -f "bin/rsbuild.js preview"; pkill -f "src/bridge/server.ts"; pkill -f "sleep 3600"
```

- `text [role=status]` shows `sclang 3.14.1 · UDP 57120`, and `text main` starts with `440 Hzfreq`. After `~freq.set(220)`, it starts with `220 Hzfreq`.
- The loop waits for the line `Local:` of the preview in `preview.log`. If nothing listens on port 3001 when the driver starts, the driver starts the dev server of the app there.
- The build takes the URL of the bridge from `bridge.config.json`, through `pluginBridge`. The region of the sine gives the widgets their busses, as in the flows above.

### The demo of ui-components

`yarn workspace ui-components dev` serves the demo of the shared controls on port 3002, from their sources. The driver opens it like the page of a plugin alone:

```bash
R="$TMPDIR/sc-app-run"; mkdir -p "$R"
(yarn workspace ui-components dev > "$R/demo.log" 2>&1 &)
for _ in $(seq 1 60); do grep -q ready "$R/demo.log" 2>/dev/null && break; sleep 0.5; done
SC_APP_PORT=3002 node .claude/skills/run-sc-app/driver.ts repl <<'EOF'
scheme light
sleep 300
shot demo-light.png
scheme dark
sleep 300
shot demo-dark.png
eval (document.querySelectorAll('[aria-label="Color scheme"] button')[1].click(), document.documentElement.className)
sleep 300
shot demo-forced-light.png
EOF
kill $(lsof -t -iTCP:3002 -sTCP:LISTEN)
```

- The page has no status line and no editor. The driver waits for the controls, whose elements carry a `data-slot`.
- `scheme` sets the scheme of the system. The buttons System, Light and Dark of the page set the class of `<html>`, which wins over it: the last shot is light, with the system in dark.
- The controls change their colors in 150 ms, so a shot right after a change of the scheme catches them halfway. The `sleep` lines wait for the end.
- The kill names the port, because other checkouts can run an `rsbuild dev` of their own.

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

- `start` runs `yarn tauri dev` in the background. Its `yarn dev:tauri` links `appdir/plugins/<id>` to the `dist/lib` of each plugin, and builds each library, then again at each change. The app reads its dev configuration in `appdir/`, and starts the bridge. The page shows a loader, and asks the app to start sclang on the UDP port of the configuration, with the include paths of the plugins. `start` waits for the window and the connection of the page, then 3 s more. The webview loads Monaco later, and nothing outside shows the end of that load. A click before then lands nowhere.
- The output of sclang goes to the output panel of the window, and to `tauri-dev.log`, with the output of the app. The loader covers the editor and the plugin panel until sclang answers.
- If another sclang already listens on that UDP port, the app starts no sclang, and the loader shows `Cannot start sclang: UDP port 57120 is busy`.
- Cmd+R does not reload the window of the app. A change of a module of the page that declines hot updates, such as `src/sclang.ts`, makes the dev server reload the page, and the page starts sclang again: the output panel shows a new startup. On 2026-12-08, two such reloads in a row each left one sclang and one scsynth.
- `click 80 77` clicks editor line 3, and the `keys` line sends Cmd+Enter.
- `move X Y` moves the mouse there, which starts a hover.
- `drag X1 Y1 X2 Y2` presses the left button at a point, drags to the other in 10 steps, and releases it. `wheel X Y DELTA cmd` scrolls there with Cmd held, up for a positive `DELTA`. On 2026-12-09, `drag 550 300 450 300` moved the handle between the editor and the plugin panel by 100 points, and `wheel 820 600 60 cmd` over the scope zoomed time.
- These events go into the mouse of the system. While the button of a `drag` is down, a move of the real mouse drags too, and moves the splits and the controls of the plugins. Ask the user to leave the mouse and the trackpad alone during a flow.
- `yarn build:packages`, and so `yarn check` and `yarn test`, empty the `dist` folders while they build. The dev server of the app then loses the sheet of `ui-components`, and the app exits. Stop the app before them.
- `close` clicks the close button, and reports the exit of the app and of its sclang. sclang quits scsynth before it exits.
- `stop` stops the app with SIGTERM. The stdin of sclang closes with the app, and sclang exits on its own. After 5 s, `stop` kills the process group of sclang. `close`, `stop` and `start` look for the sclang of the app among its children, so another sclang, such as the one of `yarn sclang`, stays. It also stops every watch build of a plugin, with a `pkill` that also reaches those of other checkouts. It needs no focus.
- Screenshots and `tauri-dev.log` go to `$SC_APP_OUT`. The default is `$TMPDIR/sc-app-run`.
- Read every screenshot. `shot` works while another app is in front. `click`, `move`, `drag`, `wheel` and `keys` refuse to run unless sc-app is the frontmost app.

Coordinates are in points from the top-left corner of the window, title bar included:

- editor line N: y = 23 + 18·N
- start of the text: x = 80
- close button: (16, 16)

`keys` takes System Events statements:

| Statement                                                                   | Effect                         |
| --------------------------------------------------------------------------- | ------------------------------ |
| `keystroke "nil.foo"`                                                       | types text                     |
| `keystroke return using command down`                                       | Cmd+Enter                      |
| `keystroke "." using command down`                                          | Cmd+.                          |
| `key code 123 using command down`                                           | moves to the start of the line |
| `key code 124 using {command down, shift down}`                             | selects to the end of the line |
| `keystroke "k" using command down`, then `keystroke "i" using command down` | hover at the cursor            |
| `keystroke space using {command down, shift down}`                          | signature help                 |
| `key code 53`                                                               | Escape                         |

## Run (human path)

```bash
yarn tauri dev
```

The page of the app starts sclang, and the status bar shows it once it answers. Closing the window stops the app and its sclang.

For the plugin `controls` in a browser, run each command in its own terminal, then open `http://localhost:3001`:

```bash
yarn sclang controls
yarn dev:plugin controls
```

`yarn sclang controls` starts sclang. The widgets of the page follow `~freq`, `~pan` and `~gate`. Evaluate the last region of the first text of the editor of the app in that sclang: it boots the server, and plays the sine that the fader, the knob and the switch drive. The sine plays on the outputs of your `startup.scd`. The app and these commands use the same ports: run one or the other.

## Test

```bash
yarn test
yarn test:sclang
cd src-tauri && cargo test
```

- `yarn test` runs the unit tests with Rstest, in about 5 s with the build of the packages. The root runs the tests of `packages/sclang-rpc`, such as the client, the OSC codec, the LSP session and the SclangService. It runs those of `packages/sclang-rpc-bridge`, for the bridge and the bridge alone. It runs those of `packages/sclang-rpc-cli`, for its commands, `bridge.config.json`, the checks of `plugin.config.ts` and the library. It runs those of `packages/ui-components`, for the names of its controls, the gestures of `ZoomFrame`, the exports of the aliases of `components.json` and the inventory of its copies. It runs those of the app, such as the region rule of Cmd+Enter, the manifest of a library, the output of sclang, the layout, its view, its store and its edit mode. It also runs the test of `scripts/plugin-folders.ts`. Then `rstest` runs the tests of `controls`, for the spec of a control and the binding of the knob. It runs those of `displays`, for the pages of its scope and the widget of the scope. It skips `template`, which has no tests.
- `yarn test:sclang` runs the tests of `packages/sclang-rpc` that start the real sclang, 4 files at a time, in about 10 s. They call every method and the language server. Then `tsc` checks every message they recorded against `packages/sclang-rpc/src/protocol.ts`, and the LSP responses against `vscode-languageserver-protocol`. Then the script builds the packages, and runs the tests of `plugins/controls/test` and `plugins/displays/test`, in about 50 s. Each of them starts sclang. A test that needs scsynth boots it on a free port with no inputs and no outputs, so nothing sounds.
- `cargo test` runs the tests of the configuration, of sclang as a child process with a fake sclang script, of the plugins folder and its include paths, and of the bridge with a fake sclang in UDP.
- Each runner prints the count of its tests. Rstest prints a report in Markdown when an agent runs it. `--reporter=default` gives its usual output.
- The tests with sclang need the RPC quark installed, and the language server tests need the LanguageServer quark.

## Gotchas

- Monaco uses EditContext in Chrome. If the CDP `keyDown` of a plain Enter carries `text: "\r"`, Enter inserts a line. A `rawKeyDown` without text does nothing.
- Monaco first draws only line 1, and draws the others after its first layout. If you read the lines when the first `.view-line` appears, you get one line. The driver waits until the count stops changing.
- React renders the state of a WebSocket message in a later task. A DOM read right after `emit` or `close` misses it, so both wait 50 ms.
- In headless Chrome, a script that assigns `scrollTop` fires no `scroll` event. Use a CDP `mouseWheel` event, as the smoke test does.
- Chrome asks for `/favicon.ico` and gets a 404, because `index.html` has no icon. WKWebView does not ask. The driver ignores this error.
- The fake WebSocket does not run sclang. For real results, use `--real`, the real app or `yarn test:sclang`.
- The fake WebSocket replaces only `ws://fake`. The dev server uses its own WebSocket for hot updates, and a fake one there breaks the page.
- An edit to `connection.ts`, `lsp.ts` or `editor/services.ts` reloads the whole page, because those modules decline hot updates. Before the reload, Rsbuild logs `HMR update failed, performing full reload` as a console error, which `errors` reports.
- A headless Chrome that a failed run leaves open keeps its page, and the page keeps connecting to the bridge. It then takes the bridge from the next client, which shows `another window took the bridge`. When the page fails, the driver kills Chrome. If the message comes back, look for processes with `sc-app-run/chrome-profile` in their command line.
- `app.sh front` failed while the Claude desktop app was in front, and worked while RustRover was in front. If macOS refuses, ask the user to click the sc-app window, or use only `shot`.
- On the first launch of one session, macOS reported the window as 990×676, and `screencapture -l` failed. System Events also saw no window. A relaunch fixed all three, and the window was 1100×750. On 2026-12-06, two relaunches did not fix it. Then `tauri-dev.log` is the check: `*** Welcome to SuperCollider` after the start shows that the page started sclang.
- WebKit does not paint a window that stays behind the windows of other apps. A screenshot of sc-app in the background can show an empty editor, or a white window, while the page works. Then the status bar and `tauri-dev.log` still show the state. Bring the window to the front only after you ask the user.
- The crash reports of sclang are `~/Library/Logs/DiagnosticReports/sclang-*.ips`.
- After `key Escape`, headless Chrome marks the page `hidden` and runs no animation frames: on 2026-12-08, 60 a second before and 0 after, and a click did not bring them back. A canvas then keeps its last frame, such as the one of the scope. Before you read a canvas, send no Escape. To evaluate code without the keys of the editor, send it on the stdin of sclang.
- A `key Home` that no element takes, such as after an `eval` whose focus failed, opens `chrome://settings/help` in a new tab of headless Chrome. The page of the driver then turns `hidden`, and the next `drag` never returns: an event of the mouse waits for a frame, and a hidden page draws none. On 2026-12-11 the tab opened in 3 of 3 tries, and the `drag` that followed in 2 of them never returned. `key Meta+a` and `key Meta+z` opened no tab. Before a `key Home`, check in the output of the `eval` that the focus is on the input.
- With the real language server, a completion popup can open while you type, and `key Enter` then takes the completion instead of a new line.
- `front` takes the focus from the user. Keys that the user types in another app then land in the editor. Ask before you drive the window while the user works.
- A click posts no mouse move, so it starts no hover. Use `move`, or Cmd+K Cmd+I.
- During a drag of the edit mode, the `AutoScroller` of dnd-kit scrolls the page or the canvas when the pointer stays near an edge. On 2026-12-11, a `drag` that ended 63 px above the bottom of a test page scrolled it by 53 px during the hold of 150 ms. So the next `drag` missed its target. Read the boxes again after a drop near an edge.
- Once, right after the switch to monaco-vscode-api, the first start showed a white window. A restart fixed it, and an empty Vite cache did not bring it back.

## Troubleshooting

- `could not create image from window`: the window is not really on screen. See the first-launch gotcha above. Run `stop`, then `start` again.
- `System Events got an error: Can’t get window 1 of process "sc-app"`: System Events does not always see the Tauri window. `app.sh` finds it through CoreGraphics in `window.js` instead.
- `sc-app is not frontmost`: run `app.sh front` first.
- `no editor line with text "..."`: the error lists the lines that are on screen. Monaco draws spaces as U+00A0, and the driver turns them back into spaces before it compares.
