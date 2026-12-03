# sclang-rpc

sclang-rpc talks to sclang through the TauriIPC quark (`quarks/TauriIPC` in sc-app). It holds:

- `src/`: the client library, for the browser and for Node. It has the RPC client, the transports, the LSP session and the message types.
- `bridge/`: a bridge between one WebSocket client and the UDP port of sclang, in Node.
- `scripts/`: the configuration, and a script that starts sclang.
- `example/`: the editor of sc-app, a Vite page that uses the library.
- `test/`: the unit tests, and the tests that start the real sclang.

The package is private. Node 24 runs its TypeScript files as they are, without a build step.

## Use the client

```ts
import { SclangClient, websocketTransport } from "sclang-rpc";

const transport = await websocketTransport(`ws://127.0.0.1:57131/?token=${token}`);
const client = new SclangClient(transport, { token });
const info = await client.request("hello");
const { ref } = await client.request("eval", { code: "1 + 2" });
client.on("changed", (params) => console.log(params));
```

- `request` takes the method, its parameters and `{ timeout }` in milliseconds. The default timeout is 30 s, and `Infinity` waits until the connection closes. `src/protocol.ts` holds the types of every method and notification.
- A failed call rejects with an `RpcError`. Its code comes from sclang, or it is one of the codes of the client:
  - -32010: the transport is closed, or nothing listens at the port of sclang.
  - -32011: the timeout passed.
  - -32012: the connection closed before the response.
- `hello` also releases the object handles of the page before it. Without a connection, sclang has no other sign that a page went away.
- In Node, `udpTransport(await connectUdp(host, port))` from `sclang-rpc/node` talks to sclang directly, without a bridge. The tests use it.
- `new LspSession(client)` gives a `reader` and a `writer` for a language client such as monaco-languageclient. The LanguageServer quark runs behind the bridge.
  - When the connection closes, stop the language client, then call `dispose` on the session.
  - `onLost` reports a language server that stopped running, as after a restart of sclang. Start a new language client then.

## Configuration

A configuration is a JSON file:

```json
{ "sclang": "127.0.0.1:57120", "wsPort": 57131, "token": "<32 hex digits>" }
```

- `sclang` is the UDP address of sclang. `npm run sclang` passes its port to sclang with `-u`.
- `wsPort` is the port of the WebSocket, on 127.0.0.1. The client sends `token` in the URL of the WebSocket, and sclang checks it in every request.
- If the file or a key is missing, the scripts write the missing keys back, with the defaults and a random token. Other keys stay. The old TCP default of `sclang`, `127.0.0.1:57130`, becomes the new default.
- The scripts read `--config <file>`. Without it, they read `SCLANG_RPC_CONFIG`, then `.dev.json` in this folder, which git ignores.
- The scripts at the root of sc-app pass the configuration of the app, so the app and the scripts share one file.

## Commands

Run them in this folder, or from the root of sc-app with `-w sclang-rpc`:

- `npm run sclang`: starts `sclang -i tauri` on the UDP port of the configuration, with its token. `SCLANG` overrides the path of sclang.
- `npm run bridge`: runs the Node bridge of the configuration.
- `npm test`: runs the unit tests.
- `npm run check`: type-checks the package.
- `npm run test:sclang`: runs the tests that start the real sclang, 4 files at a time. Then it type-checks every message that they recorded against `src/protocol.ts`. These tests need the TauriIPC quark installed, and the LSP tests need the LanguageServer quark.

## The bridge contract

Two bridges follow this contract: `bridge/bridge.ts` in Node, and `src-tauri/src/bridge.rs` in the app. The tests of each bridge check it.

- sclang listens on its language port, in UDP. There is no connection, no handshake and no heartbeat.
- The WebSocket listens on 127.0.0.1, at `wsPort`. The upgrade needs `?token=<token>`, and the bridge compares the token in constant time. It also needs an allowed `Origin`: no origin, `tauri://localhost`, `http://tauri.localhost` or `https://tauri.localhost`, or `localhost` or `127.0.0.1` on any port. Otherwise the answer is HTTP 403. A request without an upgrade gets HTTP 426.
- The bridge keeps one client at a time. A new client closes the old one with 4002 (`CLOSE_REPLACED`).
- Each client gets a UDP socket of its own, connected to the `sclang` address. The socket has a send buffer of 64 KB and a receive buffer of 4 MB. With the default buffers of macOS, a datagram stops at 9,216 bytes, and a busy receiver loses datagrams.
- Each binary message of the client goes to sclang as one datagram, and each datagram of sclang goes to the client as one binary message.
- A request is the OSC message `/tauri/ipc` with the types `,sb`, the token and the JSON text. A response or a notification is one line of JSON in one datagram.
- sclang answers at the address of each request. It sends notifications to the address of the last request with the right token.
- When nothing listens at the port of sclang, the socket gets ECONNREFUSED. The bridge then sends the client the notification `unreachable`, with a message.
- A datagram holds at most 65,507 bytes. Long LSP messages therefore travel in parts of at most 30,000 bytes, with `more: true` on all parts but the last, in both directions. Any other response over the limit becomes the error -32004.
