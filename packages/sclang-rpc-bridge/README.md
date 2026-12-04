# sclang-rpc-bridge

sclang-rpc-bridge connects one WebSocket client, such as the editor of sc-app in a browser, to the UDP port of sclang. Through it, the client of `sclang-rpc` talks to the RPC quark. It holds:

- `src/bridge.ts`: the bridge, as the function `startBridge`.
- `src/main.ts`: the command that runs the bridge of a configuration.
- `src/config.ts`: the configuration.
- `src/sclang.ts`: a script that starts sclang on the UDP port of the configuration.
- `test/`: the unit tests, with a fake sclang in UDP.

The package is private. Node 24 runs its TypeScript files as they are, without a build step.

## Configuration

A configuration is a JSON file:

```json
{ "sclang": "127.0.0.1:57120", "wsPort": 57131 }
```

- `sclang` is the UDP address of sclang. `npm run sclang` passes its port to sclang with `-u`.
- `wsPort` is the port of the WebSocket, on 127.0.0.1.
- If the file or a key is missing, the scripts write the missing keys back, with the defaults. Other keys stay.
- The bridge, the script of sclang and the Vite of the example read `--config <file>`. Without it, they read `SCLANG_RPC_CONFIG`, then `.dev.json` in this folder, which git ignores.
- The scripts at the root of sc-app pass the dev configuration of the app, so the app in dev and the scripts share one file.

## Commands

Run them in this folder, or from the root of sc-app with `-w sclang-rpc-bridge`:

- `npm run sclang`: starts `sclang -i rpc` on the UDP port of the configuration. `SCLANG` overrides the path of sclang.
- `npm run bridge`: runs the bridge of the configuration.
- `npm test`: runs the unit tests.
- `npm run check`: type-checks the package.

## The bridge contract

Two bridges follow this contract: `src/bridge.ts` of this package, and `src-tauri/src/bridge.rs` in the app. The tests of each bridge check it.

- sclang listens on its language port, in UDP. There is no connection, no handshake and no heartbeat.
- The WebSocket listens on 127.0.0.1, at `wsPort`, and accepts every client. A request without an upgrade gets HTTP 426.
- The bridge keeps one client at a time. A new client closes the old one with 4002 (`CLOSE_REPLACED`).
- Each client gets a UDP socket of its own, connected to the `sclang` address. The socket has a send buffer of 64 KB and a receive buffer of 4 MB. With the default buffers of macOS, a datagram stops at 9,216 bytes, and a busy receiver loses datagrams.
- Each binary message of the client goes to sclang as one datagram, and each datagram of sclang goes to the client as one binary message.
- A request is the OSC message `/rpc` with the type `,b` and the JSON text. A response or a notification is one line of JSON in one datagram.
- sclang answers at the address of each request, and checks neither a token nor the sender. It sends notifications to the address of the last request.
- When nothing listens at the port of sclang, the socket gets ECONNREFUSED. The bridge then sends the client the notification `unreachable`, with a message.
- A datagram holds at most 65,507 bytes. Long LSP messages therefore travel in parts of at most 30,000 bytes, with `more: true` on all parts but the last, in both directions. Any other response over the limit becomes the error -32004.

Warning: while a bridge runs, any page open in the browser can connect to its WebSocket, from any site. The page can then run code in sclang with `eval`, shell commands included. The bridge checks neither a token nor the `Origin` of the page.
