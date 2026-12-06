# TODO

- The RPC quark answers `/rpc` from any address. sclang listens on UDP on every interface, and `RPC.ipc` in `quarks/RPC/classes/RPC.sc` checks no sender. So while sclang runs, any host on the network can run code as the user, for example with `eval` of `"…".unixCmd`.
  - On 2026-12-04, an `eval` sent to the LAN address of the machine got its answer. The macOS firewall was off.
  - `StartUp.add { this.autoStart }` turns on `/rpc` in every sclang with the quark installed, the sclang of the IDE included. The app starts its sclang at each launch.
  - Fix: `RPC.ipc` drops a request whose sender is not 127.0.0.1. Both bridges and the tests send from there.
- A debug build can write its default catalog of the plugins into the configuration of the release app. Without `SC_APP_DIR`, `config::dev_dir` gives no directory. A debug build then reads `~/Library/Application Support/com.nick.sc-app/config.json`, the file of the release app. `load_or_create` in `src-tauri/src/config.rs` writes the missing keys there, with the defaults of the debug build.
  - `default_plugins` points to `http://localhost:3001/mf-manifest.json` in a debug build. After that, the release app looks for the example on port 3001. When no dev server runs there, the example does not load.
  - If that file has no `plugins` key yet, a debug build that starts without the `tauri` script writes it. An example is `cargo run` in `src-tauri`. On 2026-12-04, the file on this machine had no `plugins` key.
  - Fix: `load_or_create` keeps the default of `plugins` in memory, and writes only the other missing keys. A test checks that it leaves `plugins` out of the file. Also change `docs/app.md` and `CLAUDE.md`: they say that the app writes every missing key.
- The smoke check `status bar shows a gone sclang` of `.claude/skills/run-sc-app/driver.mjs` fails, on `main` too. After the notification `unreachable`, `connectSclang` sends `hello` at once, and the fake sclang of the driver answers every `hello`. So the status is ready again before the check reads it, 50 ms later.
  - On 2026-12-04, `calls` after `unreachable` showed `hello` and `lsp.available`, and `.status` showed `sclang 3.14.1 · UDP 57120`.
  - Fix: after `unreachable`, the fake leaves `hello` unanswered until the next `eval`. The next check, an evaluation that makes sclang ready again, then tests the path that it names.
