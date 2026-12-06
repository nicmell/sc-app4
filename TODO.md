# TODO

- The RPC quark answers `/rpc` from any address. sclang listens on UDP on every interface, and `RPC.ipc` in `quarks/RPC/classes/RPC.sc` checks no sender. So while sclang runs, any host on the network can run code as the user, for example with `eval` of `"…".unixCmd`.
  - On 2026-12-04, an `eval` sent to the LAN address of the machine got its answer. The macOS firewall was off.
  - `StartUp.add { this.autoStart }` turns on `/rpc` in every sclang with the quark installed, the sclang of the IDE included. The app starts its sclang at each launch.
  - Fix: `RPC.ipc` drops a request whose sender is not 127.0.0.1. Both bridges and the tests send from there.
- The smoke check `status bar shows a gone sclang` of `.claude/skills/run-sc-app/driver.mjs` fails, on `main` too. After the notification `unreachable`, `connectSclang` sends `hello` at once, and the fake sclang of the driver answers every `hello`. So the status is ready again before the check reads it, 50 ms later.
  - On 2026-12-04, `calls` after `unreachable` showed `hello` and `lsp.available`, and `.status` showed `sclang 3.14.1 · UDP 57120`.
  - Fix: after `unreachable`, the fake leaves `hello` unanswered until the next `eval`. The next check, an evaluation that makes sclang ready again, then tests the path that it names.
