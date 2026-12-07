# sclang-rpc

sclang-rpc talks to sclang through the RPC quark (`quarks/RPC` in sc-app). It holds:

- `src/`: the client library, for the browser and for Node. It has the RPC client, the transports, the LSP session and the message types. It also has the connection of a page, and the service that one user of that connection gets. `src/react/` holds the React bindings.
- `test/`: the unit tests, and the tests that start the real sclang.

The package is private. Inside sc-app, the workspaces and Node 24 use its TypeScript files as they are, through the export condition `source`. Rslib builds `dist` for a project outside sc-app, where Node does not run TypeScript under `node_modules`.

The CLI, with its bridge between a WebSocket client and sclang, is the workspace `sclang-rpc-bridge`, in `packages/sclang-rpc-bridge`.

## Use the client

```ts
import { SclangClient, websocketTransport } from "sclang-rpc";

const transport = await websocketTransport("ws://127.0.0.1:57131");
const client = new SclangClient(transport);
transport.onStart(async () => {
  // Until sclang compiled its class library and listens at its UDP port, hello fails.
  while (!(await client.request("hello", undefined, { timeout: 2000 }).then(() => true, () => false))) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const { ref } = await client.request("eval", { code: "1 + 2" });
});
client.on("changed", (params) => console.log(params));
```

- `request` takes the method, its parameters and `{ timeout }` in milliseconds. The default timeout is 30 s, and `Infinity` waits until the connection closes. `src/protocol.ts` holds the types of every method and notification.
- A failed call rejects with an `RpcError`. Its code comes from sclang, or it is one of the codes of the client:
  - -32010: the transport is closed, or nothing listens at the port of sclang.
  - -32011: the timeout passed.
  - -32012: the connection closed before the response.
- `hello` also releases the object handles of the page before it. Without a connection, sclang has no other sign that a page went away.
- `websocketTransport` gives a `BridgeTransport`: the WebSocket of a bridge, whose messages [the bridge](../../docs/bridge.md) lists. The client reads its messages `/rpc`. It also has the other channels:
  - `sendStdin(bytes)` writes the bytes to the stdin of sclang, and `onStdio` gets each chunk of the output of sclang.
  - `start()` and `stop()` start and stop sclang. `onStart` gets the pid of each `/start`, and `onStop` the reason of each `/stop`.
  - `sendLsp`, `onLsp` and `onLspClosed` carry the channel of the language server.
- In Node, `udpTransport(await connectUdp(host, port))` from `sclang-rpc/node` talks to sclang directly, without a bridge. The tests use it.
- `new LspSession(client, channel, { port, capabilities })` gives a `reader` and a `writer` for a language client such as monaco-languageclient. `bridgeChannel(transport)` gives the channel, on the messages `/lsp` of the WebSocket of the bridge, where the LanguageServer quark sends its messages.
  - `port` is the TCP port of the channel, which `lsp.start` needs. A page gets it as `lspPort` of its `Bridge`.
  - `capabilities` are the capabilities of the server that the session answers to `initialize`.
  - `onLost` reports a channel that closed, as after a recompile or a restart of sclang. Start a new language client then.
  - To stop, stop the language client, then call `dispose` on the session, which closes the channel.

## Connect a page

A page connects with `connectSclang`, and gives `SclangRpcProvider` a service over that connection:

```tsx
import { connectSclang, createSclangService } from "sclang-rpc";
import { SclangRpcProvider } from "sclang-rpc/react";

const connection = connectSclang({ url: "ws://127.0.0.1:57131" });
const service = createSclangService(connection);

root.render(
  <SclangRpcProvider service={service}>
    <App />
  </SclangRpcProvider>,
);
```

- `connectSclang` connects through a bridge, which starts sclang. It says `hello` to each new sclang, from its `/start` until sclang answers. It tries again every second, until another page takes the bridge. A page makes one connection: a second one takes the bridge from the first.
- `connection.onStatus` gives the status of the connection, and `statusText` gives its text. The status is `starting` from `/start` to the answer of `hello`, and `stopped` with the reason of `/stop`.
- `connection.start()` and `connection.stop()` start and stop sclang. `connection.sendStdin(text)` writes to its stdin, and `connection.onStdio` gets its output on each WebSocket.
- `connection.lspChannel()` gives the channel of the language server on the WebSocket of now.
- `connection.on(method, listener)` hears a notification on each WebSocket of the connection, whether sclang answers or not.
- `createSclangService(connection)` gives one user of the connection, such as a plugin, a `SclangService`. The service refuses `hello` and `release` with `all`, which act on every user. `dispose` releases the handles and the subscriptions of that user.
- A page that shares its connection gives each user a service of its own. The app gives its plugins one service, in the `SclangRpcProvider` at its root.
- Under `SclangRpcProvider`, `useSclang()` returns the service, and `useSclangReady()` is true while sclang answers.
- React is an optional peer dependency: only `sclang-rpc/react` needs it.

## Commands

Run them in this folder, or from the root of sc-app with `-w sclang-rpc`:

- `npm test`: runs the unit tests.
- `npm run check`: type-checks the package.
- `npm run build`: builds the package with Rslib.
- `npm run test:sclang`: runs the tests that start the real sclang, 4 files at a time. Then it type-checks every message that they recorded against `src/protocol.ts`. These tests need the RPC quark installed, and the LSP tests need the LanguageServer quark.
