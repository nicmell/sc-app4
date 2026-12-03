# sclang-rpc

sclang-rpc talks to sclang through the TauriIPC quark (`quarks/TauriIPC` in sc-app). It holds:

- `src/`: the client library, for the browser and for Node. It has the RPC client, the transports, the LSP session and the message types.
- `bridge/`: a bridge between one WebSocket client and one sclang, in Node.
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
  - -32010: the transport is closed.
  - -32011: the timeout passed.
  - -32012: the connection closed before the response.
- `tcpTransport(socket)` in `sclang-rpc/node` wraps a `net.Socket` of the connection of sclang. The tests use it, because they play the part of the bridge.
- `new LspSession(client)` gives a `reader` and a `writer` for a language client such as monaco-languageclient. The LanguageServer quark runs behind the bridge. When the connection closes, stop the language client, then call `dispose` on the session.

## Configuration

A configuration is a JSON file:

```json
{ "sclang": "127.0.0.1:57130", "wsPort": 57131, "token": "<32 hex digits>" }
```

- `sclang` is the address where the bridge waits for sclang. `wsPort` is the port of the WebSocket, on 127.0.0.1. The client sends `token` in the URL of the WebSocket.
- If the file or a key is missing, the scripts write the missing keys back, with the defaults and a random token. Other keys stay.
- The scripts read `--config <file>`. Without it, they read `SCLANG_RPC_CONFIG`, then `.dev.json` in this folder, which git ignores.
- The scripts at the root of sc-app pass the configuration of the app, so the app and the scripts share one file.

## Commands

Run them in this folder, or from the root of sc-app with `-w sclang-rpc`:

- `npm run sclang`: starts `sclang -i tauri`, and the quark connects to the bridge of the configuration. `SCLANG` overrides the path of sclang.
- `npm run bridge`: runs the Node bridge of the configuration.
- `npm test`: runs the unit tests.
- `npm run check`: type-checks the package.
- `npm run test:sclang`: runs the tests that start the real sclang, 4 files at a time. Then it type-checks every message that they recorded against `src/protocol.ts`. These tests need the TauriIPC quark installed, and the LSP tests need the LanguageServer quark.

## The bridge contract

Two bridges follow this contract: `bridge/bridge.ts` in Node, and `src-tauri/src/bridge.rs` in the app. The tests of each bridge check it.

- sclang cannot accept a TCP connection, so the bridge listens at the `sclang` address, and the quark connects to it. The bridge keeps one connection of sclang at a time. A new connection closes the old one, and closes the client with 4001.
- The WebSocket listens on 127.0.0.1, at `wsPort`. The upgrade needs `?token=<token>`, and the bridge compares the token in constant time. It also needs an allowed `Origin`: no origin, `tauri://localhost`, `http://tauri.localhost` or `https://tauri.localhost`, or `localhost` or `127.0.0.1` on any port. Otherwise the answer is HTTP 403. A request without an upgrade gets HTTP 426.
- The bridge keeps one client at a time. A new client closes the old one with 4002. Without sclang, the bridge accepts the client and closes it with 4001. When sclang disconnects, the bridge closes the client with 4001.
- The binary messages of the client go to sclang as they are, and the bytes of sclang go to the client as binary messages. A request is an OSC frame: a u32 length, then `/tauri/ipc` with the types `,sb`, the token and the JSON text. Responses and notifications are lines of JSON.
- sclang notices a closed connection only through a failed write. The quark therefore writes an empty line every second. Clients skip empty lines.

| Close code | Constant | Meaning |
| --- | --- | --- |
| 4001 | `CLOSE_SCLANG_GONE` | sclang is not connected, or it connected again |
| 4002 | `CLOSE_REPLACED` | another client took the bridge |
