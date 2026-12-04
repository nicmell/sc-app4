# sclang-rpc

sclang-rpc talks to sclang through the RPC quark (`quarks/RPC` in sc-app). It holds:

- `src/`: the client library, for the browser and for Node. It has the RPC client, the transports, the LSP session and the message types. It also has the connection of a page, and the service that one user of that connection gets. `src/react/` holds the React bindings.
- `test/`: the unit tests, and the tests that start the real sclang.

The package is private. Inside sc-app, the workspaces and Node 24 use its TypeScript files as they are, through the export condition `source`. Rslib builds `dist` for a project outside sc-app, where Node does not run TypeScript under `node_modules`.

The CLI with the Node bridge between a WebSocket client and sclang is the workspace `sclang-rpc-bridge`, in `packages/sclang-rpc-bridge`.

## Use the client

```ts
import { SclangClient, websocketTransport } from "sclang-rpc";

const transport = await websocketTransport("ws://127.0.0.1:57131");
const client = new SclangClient(transport);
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

## Connect a page

A page with a connection of its own gives `SclangRpcProvider` the bridge:

```tsx
import { SclangRpcProvider } from "sclang-rpc/react";

root.render(
  <SclangRpcProvider bridge={{ url: "ws://127.0.0.1:57131" }} main={"~freq = Bus.control(s, 1);"}>
    <App />
  </SclangRpcProvider>,
);
```

- The Provider makes one connection per page and bridge with `connectSclang`, and wraps it in `createSclangService`. With `main`, it evaluates that code each time sclang answers, with `evaluateOnReady`.
- `connectSclang` connects through a bridge, and says `hello` to each new client. It tries again every second, until another page takes the bridge.
- `createSclangService(connection)` gives one user of the connection, such as a plugin, a `SclangService`. The service refuses `hello` and `release` with `all`, which act on every user. `dispose` releases the handles and the subscriptions of that user.
- A page that shares its connection, such as the app with its plugins, gives each user a service of its own, and `<SclangRpcProvider service={service}>`.
- Under `SclangRpcProvider`, `useSclang()` returns the service, and `useSclangReady()` is true while sclang answers. Under a Provider with a bridge, `useSclangStatus()` gives the status of the connection.
- `sclang-rpc/react` imports the rest of the package by its name, `sclang-rpc`. Module Federation shares a package by its name, so the bundle of a plugin keeps one copy of the client.
- React is an optional peer dependency: only `sclang-rpc/react` needs it.

## Commands

Run them in this folder, or from the root of sc-app with `-w sclang-rpc`:

- `npm test`: runs the unit tests.
- `npm run check`: type-checks the package.
- `npm run build`: builds the package with Rslib.
- `npm run test:sclang`: runs the tests that start the real sclang, 4 files at a time. Then it type-checks every message that they recorded against `src/protocol.ts`. These tests need the RPC quark installed, and the LSP tests need the LanguageServer quark.
