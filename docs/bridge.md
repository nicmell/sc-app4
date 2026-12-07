# The bridge

A bridge connects one WebSocket client, such as a page of sc-app, to the UDP port of sclang. One bridge, the crate `crates/bridge`, follows the contract below, and its tests check it. It runs in two hosts: the app links the crate, and the CLI loads it as the Node addon of `crates/bridge-node`, through `startBridge` of `packages/sclang-rpc-bridge/src/bridge.ts`. The bridge also has the channel of the language server, and in the app it also carries the stdio of sclang. A section below describes each.

## The contract

- sclang listens on its language port, in UDP. There is no connection, no handshake and no heartbeat.
- The WebSocket listens on 127.0.0.1, at `port`, and accepts every client. A request without an upgrade gets HTTP 426.
- The host binds the listener of the WebSocket, and can add its own routes. The app adds `GET /plugins/` with the list of its plugins, which it makes at its start, and `GET /plugins/<path>` with a file of their folder. [The app](app.md) describes both.
- A host can give the bridge a folder, `files`. The server of a built page, in `dist/server/index.mjs`, gives it the files of that page. [Plugins](plugins.md) describes it.
- The bridge serves `files` with `ServeDir` of tower-http: a `GET` or a `HEAD` gets a file, and `/` its `index.html`. A file comes with `Last-Modified` and `Cache-Control: no-cache`, so the browser asks again each time, and gets 304 for a file that did not change. The bridge looks for each file at each request, so a new build of the page needs no new start of the server. `Range` works.
- The bridge keeps one client at a time. A new client closes the old one with 4002 (`CLOSE_REPLACED`).
- A bridge that stops closes its client and the client of `/lsp` with 1001, and closes the connection of sclang to the language server. Then its ports are free. The CLI stops the bridge at `close()`, which calls `Bridge::stop`. `stop` returns even while an HTTP client reads no more of an answer. The app drops its `Bridge` without `stop`: its bridge runs until the app exits, and sends no 1001.
- In Node, a running bridge keeps the process alive, and `close()` lets it exit.
- When the bridge starts, it resolves the host of the `sclang` address to an IPv4 address. If the host does not resolve, or has no IPv4 address, the bridge does not start.
- Each client gets a UDP socket of its own, connected to that address. The socket has a send buffer of 64 KB and a receive buffer of 4 MB. With the default buffers of macOS, a datagram stops at 9,216 bytes, and a busy receiver loses datagrams.
- If the UDP socket of a client does not open, the bridge closes the client with 1011, and the reason `cannot open a UDP socket:` followed by the error.
- Each binary message of the client goes to sclang as one datagram, except a `/stdio/send` of the stdio of sclang. Each datagram of sclang goes to the client as one binary message.
- A request is the OSC message `/rpc` with the type `,b` and the JSON text. A response or a notification is one line of JSON in one datagram.
- sclang answers at the address of each request, and checks neither a token nor the sender. It sends notifications to the address of the last request.
- When nothing listens at the port of sclang, the socket gets ECONNREFUSED. The bridge then sends the client the notification `unreachable`, with a message.
- A datagram holds at most 65,507 bytes. A response over the limit becomes the error -32004.

```mermaid
sequenceDiagram
  participant Client as WebSocket client
  participant Bridge as Bridge
  participant Sclang as sclang
  Client->>Bridge: upgrade on 127.0.0.1:port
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

## The channel of the language server

A bridge joins the LanguageServer quark in sclang to one client of the WebSocket at `/lsp`. The messages of the language server travel there, outside the RPC, with no limit of size. `crates/bridge/src/lsp.rs` holds the channel.

- The configuration of the app has `lsp.enabled` and `lsp.port`, which [the app](app.md) describes. The CLI reads the same keys in `bridge.lsp` of `plugin.config.ts`, which [the plugins](plugins.md) describe. Both ports are 57132 by default.
- When the channel is on, the bridge binds a TCP listener on 127.0.0.1, at that port, before its WebSocket. On a busy port, the bridge runs without the channel, and logs the port.
- If its bridge has the channel, the host of a page gives it `lspPort`, in `window.__SCLANG_RPC__`. Without `lspPort`, the page opens no `/lsp`.
- sclang cannot listen on TCP, so it dials the bridge, at the first `lsp.start`, at the port that the page gives: its `lspPort`.
- The connection lives as long as the class library: a recompile closes it, and the next `lsp.start` dials again.
- The bridge keeps one connection of sclang. While it is open, the bridge closes every new connection at once. At a recompile, sclang closes its connection, then dials again. sclang does not see a connection that the bridge closes, so a new connection must not replace an open one.
- The bridge keeps one client of `/lsp`. A new client closes the old one with 4002.
- Each text or binary message of the client goes to sclang as the OSC message `/lsp` with the type `,b` and the JSON. Its length comes first, in 4 bytes, big-endian. The JSON travels as a blob, because an OSC string becomes a Symbol in sclang, which sclang keeps until it exits.
- Until sclang connects, the bridge keeps the messages of the client in order. When the client goes, or another client takes its place, the bridge drops them. A client that another client replaced sends nothing more to sclang.
- sclang writes the stream of the LanguageServer quark: `Content-Length`, a blank line, then the JSON. The bridge cuts the stream at each `Content-Length`, and sends each JSON to the client as one text message. Without a client, it drops the message.
- A header without `Content-Length`, a header over 1,024 bytes or a message over 64 MiB ends the connection of sclang.
- When the connection of sclang ends, the bridge closes the client of `/lsp` with 1011. The page then starts a new language client.
- Without the channel, `/lsp` answers 404, so that a client of `/lsp` never takes the WebSocket of the RPC. With the channel, a request to `/lsp` without an upgrade gets 426.

```mermaid
sequenceDiagram
  participant Page
  participant Bridge as Bridge
  participant Sclang as sclang
  Page->>Bridge: WebSocket at /lsp
  Page->>Sclang: lsp.start, through the RPC
  Sclang->>Bridge: TCP connection to 127.0.0.1:lsp.port
  Sclang-->>Page: the capabilities of the server
  Page->>Bridge: one text message
  Bridge->>Sclang: /lsp ,b with the JSON, after its length
  Sclang->>Bridge: Content-Length, then the JSON
  Bridge-->>Page: one text message
```

## The stdio of sclang

With `stdio.enabled` of the configuration of the app, true by default, the bridge of the app carries the stdio of sclang. The CLI gives its bridge no stdio. `crates/bridge/src/stdio.rs` holds the readers, the ring and the writer, and `crates/bridge/src/bridge.rs` serves them to the client.

- The app gives sclang a pipe for its stdin, and a Unix socket for each of its stdout and its stderr. The sockets of sclang have `SO_NOSIGPIPE`. So when the app dies, a post of sclang fails without SIGPIPE, and sclang still runs `ShutDown`, which quits scsynth. Through a pipe, SIGPIPE killed sclang first. The children of sclang keep the default SIGPIPE.
- One thread for each of stdout and stderr reads at most 8,192 bytes at a time. It never cuts a UTF-8 character: it keeps an incomplete end for the next read.
- Each chunk gets a number from one counter, which both streams share. The chunk goes to the stdout or the stderr of the app, and to a ring that keeps the last 1 MiB. The readers never wait for the client.
- When a client opens the WebSocket, the bridge sends it the newest chunks of the ring, up to 256 KiB, then each new chunk. So a page sees the output that came before it connected, such as the errors of a failed compile.
- With the whole ring of 1 MiB, as 150,000 short chunks, a page got the answer to `hello` after its timeout of 2 s. With the newest 256 KiB, it got the answer within 1 s.
- Each chunk goes as the notification `stdio`, one line of JSON: `{"jsonrpc":"2.0","method":"stdio","params":{"stream":"out","seq":12,"text":"-> 3\n"}}`. The chunks that the bridge sends at one time share binary messages of about 64 KB.
- `stream` is `"out"` or `"err"`, `seq` is the number of the chunk, and `text` holds its bytes as UTF-8. A byte that is not UTF-8 becomes U+FFFD.
- A client that falls behind the ring goes on from the oldest chunk of the ring. The gap in `seq` shows what it missed. A new WebSocket gets the newest chunks again, so a page keeps the last `seq` that it showed.
- A binary message of the client that starts with the OSC address `/stdio/send` and the type tags `,b` does not go to UDP. A thread writes its blob to the stdin of sclang. A write that waits for a busy sclang delays only that thread.
- A write that fails, as to a sclang that exited, adds the chunk `ERROR: cannot write to the stdin of sclang: …` to the stream `err`. So the page shows why an evaluation went nowhere.
- A `/stdio/send` whose blob does not fit the message goes nowhere, and the log says so.
- At its exit, the app closes the stdin of sclang through that thread.
- Without stdio, a `/stdio/send` goes to UDP like any other message, and sclang ignores it. A page without `stdio` in its `Bridge` never sends it.

```mermaid
sequenceDiagram
  participant Page
  participant Bridge as Bridge of the app
  participant Sclang as sclang
  Sclang->>Bridge: stdout and stderr, through the sockets, from its start
  Bridge->>Bridge: each chunk goes to the ring, and to the output of the app
  Page->>Bridge: open the WebSocket
  Bridge-->>Page: the newest chunks of the ring, as notifications stdio
  Page->>Bridge: /stdio/send with the code and a form feed
  Bridge->>Sclang: the bytes, on its stdin
  Sclang->>Bridge: -> and the result, on stdout
  Bridge-->>Page: the notification stdio
```

Warning: while a bridge runs, any page open in the browser can connect to its WebSocket, from any site. The page can then run code in sclang with `eval`, or with `/stdio/send` on the bridge of the app, shell commands included. The bridge checks neither a token nor the `Origin` of the page. The page can also read the list and the files of the plugins of the app, from the bridge of the app. Any process of the machine can also connect to `lsp.port` before sclang does, because the channel has no token. That process then gets the messages of the page, and the language server stays off until the process disconnects and sclang recompiles.
