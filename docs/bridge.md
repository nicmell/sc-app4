# The bridge

A bridge connects one WebSocket client, such as a page of sc-app, to the UDP port of sclang. Two bridges follow the contract below: the Rust bridge of the app in `src-tauri/src/bridge.rs`, and the Node bridge of the CLI in `packages/sclang-rpc-bridge/src/bridge.ts`. The tests of each bridge check it.

## The contract

- sclang listens on its language port, in UDP. There is no connection, no handshake and no heartbeat.
- The WebSocket listens on 127.0.0.1, at `wsPort`, and accepts every client. A request without an upgrade gets HTTP 426.
- The Rust bridge also answers `GET /plugins/` with the list of the plugins of the app, which it makes at its start. It answers `GET /plugins/<path>` with a file of their folder. [The app](app.md) describes both.
- The Node bridge of a built page, in `dist/server/index.mjs`, answers `GET` with the files of that page, and `/` with its `index.html`. [Plugins](plugins.md) describes it. Every other Node bridge answers 426.
- That bridge serves the files with `sirv`. It sends an ETag and `Cache-Control: no-cache`, so the browser asks again each time, and gets 304 for a file that did not change. It looks for each file at each request, so a new build of the page needs no new start of the server. It ignores `Range`, and a file that it cannot open resets only its own request.
- The bridge keeps one client at a time. A new client closes the old one with 4002 (`CLOSE_REPLACED`).
- When the bridge starts, it resolves the host of the `sclang` address to an IPv4 address. If the host does not resolve, or has no IPv4 address, the bridge does not start.
- Each client gets a UDP socket of its own, connected to that address. The socket has a send buffer of 64 KB and a receive buffer of 4 MB. With the default buffers of macOS, a datagram stops at 9,216 bytes, and a busy receiver loses datagrams.
- If the UDP socket of a client does not open, the bridge closes the client with 1011, and the reason `cannot open a UDP socket:` followed by the error.
- Each binary message of the client goes to sclang as one datagram, and each datagram of sclang goes to the client as one binary message.
- A request is the OSC message `/rpc` with the type `,b` and the JSON text. A response or a notification is one line of JSON in one datagram.
- sclang answers at the address of each request, and checks neither a token nor the sender. It sends notifications to the address of the last request.
- When nothing listens at the port of sclang, the socket gets ECONNREFUSED. The bridge then sends the client the notification `unreachable`, with a message.
- A datagram holds at most 65,507 bytes. Long LSP messages therefore travel in parts of at most 30,000 bytes, with `more: true` on all parts but the last, in both directions. Any other response over the limit becomes the error -32004.

```mermaid
sequenceDiagram
  participant Client as WebSocket client
  participant Bridge as Bridge
  participant Sclang as sclang
  Client->>Bridge: upgrade on 127.0.0.1:wsPort
  Bridge->>Bridge: a UDP socket of its own, connected to sclang
  Client->>Bridge: binary message, /rpc ,b with the JSON request
  Bridge->>Sclang: one datagram
  Sclang-->>Bridge: one datagram, with the JSON response
  Bridge-->>Client: one binary message
  Sclang-->>Bridge: a notification, to the address of the last request
  Bridge-->>Client: one binary message
```

```mermaid
sequenceDiagram
  participant First as First client
  participant Second as Second client
  participant Bridge as Bridge
  participant Socket as UDP socket of the second client
  Second->>Bridge: upgrade
  Bridge->>First: close with 4002
  Second->>Bridge: a request
  Bridge->>Socket: one datagram to the port of sclang
  Note over Socket: Nothing listens on that port
  Socket-->>Bridge: ECONNREFUSED
  Bridge-->>Second: the notification unreachable
```

Warning: while a bridge runs, any page open in the browser can connect to its WebSocket, from any site. The page can then run code in sclang with `eval`, shell commands included. The bridge checks neither a token nor the `Origin` of the page. The page can also read the list and the files of the plugins of the app, from the Rust bridge.
