# The bridge

A bridge connects one WebSocket client, such as a page of sc-app, to sclang. When a client connects, the bridge starts sclang. The RPC, the stdio of sclang and the channel of the language server all travel on that one WebSocket. One bridge, the crate `crates/bridge`, follows the contract below, and its tests check it. It runs in two hosts: the app links the crate, and the CLI loads it as the Node addon of `crates/bridge-node`, through `startBridge` of `packages/sclang-rpc-bridge/src/bridge.ts`.

## The contract

- The WebSocket listens on 127.0.0.1, at `port`, and accepts every client at a path that is not a route of the host. A request without an upgrade gets HTTP 426.
- The host binds the listener of the WebSocket, and can add its own routes. The app adds `GET /plugins/` with the list of its plugins, which it makes at its start, and `GET /plugins/<path>` with a file of their folder. [The app](app.md) describes both.
- A host can give the bridge a folder, `files`. The server of a built page, in `dist/server/index.mjs`, gives it the files of that page. [Plugins](plugins.md) describes it.
- The bridge serves `files` with `ServeDir` of tower-http: a `GET` or a `HEAD` gets a file, and `/` its `index.html`. A file comes with `Last-Modified` and `Cache-Control: no-cache`, so the browser asks again each time, and gets 304 for a file that did not change. The bridge looks for each file at each request, so a new build of the page needs no new start of the server. `Range` works.
- The bridge keeps one client at a time. A new client closes the old one with 4002 (`CLOSE_REPLACED`).
- A message of the WebSocket can hold 64 MiB and 1 KiB, so that an LSP message of 64 MiB fits with its OSC header. By default, axum refuses a frame over 16 MiB, and a browser sends each message as one frame.
- When the bridge starts, it resolves the host of the `sclang` address to an IPv4 address. If the host does not resolve, or has no IPv4 address, the bridge does not start.
- Each client gets a UDP socket of its own, connected to that address. The socket has a send buffer of 64 KB and a receive buffer of 4 MB. With the default buffers of macOS, a datagram stops at 9,216 bytes, and a busy receiver loses datagrams.
- If the UDP socket of a client does not open, the bridge closes the client with 1011, and the reason `cannot open a UDP socket:` followed by the error.
- A bridge that stops closes its client with 1001, closes the connection of sclang to the language server, and stops sclang. Then its ports are free. `stop` returns once sclang exited, even while an HTTP client reads no more of an answer.
- The app stops its bridge at its exit. The CLI stops it at `close()`, which calls `Bridge::stop`. In Node, a running bridge keeps the process alive, and `close()` lets it exit.

## The messages

Each message of the WebSocket is one binary OSC message, both ways. Its address names its channel. `crates/bridge/src/osc.rs` reads and writes them, and `packages/sclang-rpc/src/codec.ts` does it for the page.

From the client to the bridge:

| Message | The bridge |
| --- | --- |
| `/rpc ,b` and a JSON request | sends the message to sclang as one datagram, as it is. |
| `/stdio ,b` and bytes | writes the bytes to the stdin of sclang. |
| `/lsp ,b` and an LSP message | writes the message to the connection of the language server, after its length. |
| `/start` | starts sclang. While sclang runs, it answers with `/start` and the pid. |
| `/stop` | stops sclang. |
| Any other message | sends it to sclang as one datagram, as it is. |

From the bridge to the client:

| Message | When |
| --- | --- |
| `/rpc ,b` and a datagram | At each datagram of sclang: a response or a notification of the RPC, one line of JSON. The notification `unreachable` of the bridge comes the same way. |
| `/stdio ,b` and lines of JSON | At each chunk of the output of sclang, one line per chunk. |
| `/lsp ,b` and an LSP message | At each message of the language server. |
| `/lsp/closed` | When the connection of the language server ends, as at a recompile. |
| `/start ,i` and the pid | When sclang starts, and in answer to each `/start` while it runs. |
| `/stop ,s` and the reason | When sclang stops or exits, with its code or its signal, and when it cannot start. |

- A `/stdio` or a `/lsp` whose blob does not fit the message goes nowhere, and the log says so.
- The bridge never parses the JSON of the RPC or of the language server.

## The RPC

- sclang listens on its language port, in UDP. There is no connection, no handshake and no heartbeat.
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
  Client->>Bridge: /rpc ,b with the JSON request
  Bridge->>Sclang: the message, as one datagram
  Sclang-->>Bridge: one datagram, with the JSON response
  Bridge-->>Client: /rpc ,b with the datagram
  Sclang-->>Bridge: a notification, to the address of the last request
  Bridge-->>Client: /rpc ,b with the notification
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

## The life of sclang

The bridge owns sclang. `crates/bridge/src/sclang.rs` holds its life.

```mermaid
stateDiagram-v2
  state "stopped" as stopped
  state "running" as running
  state "stopping" as stopping
  [*] --> stopped
  stopped --> running: a client connects, or /start
  stopped --> stopped: the start fails, and /stop says why
  running --> stopping: /stop, 5 s after the last client, or the stop of the bridge
  running --> stopped: sclang exits by itself, and /stop gives its code
  stopping --> stopped: sclang exits, or the kill after 5 s
```

- A client that connects starts sclang, or gets `/start` with the pid of the sclang that runs. A client that replaces another keeps that sclang.
- The bridge starts `sclangPath -i rpc -u PORT`, where `PORT` is the port of the `sclang` address, with `SCLANG_RPC_PORT` set to `PORT`. sclang runs in the working folder of the host.
- Before each start, the bridge refuses a busy UDP port, and `/stop` gives the error. Without the check, sclang takes the next free port, and the bridge then talks to whatever listens on the port.
- After the last client closes, sclang runs for 5 s, then stops. A client that connects within that time keeps it. So a reload of the page keeps sclang. The page of the app reconnected 21 to 226 ms after a reload. The page of a plugin alone reconnected 9 to 10 ms after it.
- A stop closes the stdin of sclang. sclang then runs `ShutDown`, which quits scsynth, and exits. After 5 s, the bridge kills it.
- The bridge checks the exit of sclang with `try_wait` of `std::process`, every 50 ms. It does not use `tokio::process`, which waits for SIGCHLD: libuv also handles that signal in a Node process.
- If sclang exits by itself, as at `0.exit`, a crash or a failed compile, the bridge sends `/stop` with its code or signal. Nothing starts sclang again: the page offers the start.
- The bridge takes the orders of its clients in turn. So a `/start` during a stop waits for the end of the stop.
- When sclang stops, the bridge drops the messages for the language server that wait for its connection.

## The stdio of sclang

The bridge reads the output of sclang, and writes its stdin. `crates/bridge/src/stdio.rs` holds the readers, the ring and the writer, and `crates/bridge/src/bridge.rs` serves them to the client.

- The bridge gives sclang a pipe for its stdin, and a Unix socket for each of its stdout and its stderr. The sockets of sclang have `SO_NOSIGPIPE`. So when the host dies, a post of sclang fails without SIGPIPE, and sclang still runs `ShutDown`, which quits scsynth. Through a pipe, SIGPIPE killed sclang first. The children of sclang keep the default SIGPIPE.
- One thread for each of stdout and stderr reads at most 8,192 bytes at a time. It never cuts a UTF-8 character: it keeps an incomplete end for the next read.
- Each chunk gets a number from one counter, which both streams share. The chunk goes to a ring that keeps the last 1 MiB. With `echo`, it also goes to the stdout or the stderr of the host. The app and the CLI ask for the echo. The readers never wait for the client.
- The ring lives as long as the bridge, across the processes of sclang, so the numbers keep rising.
- At each start and stop, the bridge writes a line to the ring, such as `sclang started, pid 4242` or `sclang stopped: exited with code 0`. The line of the start comes before the first output of that sclang, and the line of the stop after its last output.
- When a client connects, the bridge sends it the newest chunks of the ring, up to 256 KiB, then each new chunk. So a page sees the output that came before it connected, such as the errors of a failed compile.
- With the whole ring of 1 MiB, as 150,000 short chunks, a page got the answer to `hello` after its timeout of 2 s. With the newest 256 KiB, it got the answer within 1 s.
- Each chunk goes as one line of JSON in `/stdio`: `{"ring":3069542417,"stream":"out","seq":12,"text":"-> 3\n"}`. The chunks that the bridge sends at one time share messages of about 64 KB.
- `ring` is the id of the ring: the time of its creation in milliseconds, modulo 2^32. A new bridge has a new ring, whose `seq` starts again at 0.
- `stream` is `"out"` or `"err"`, `seq` is the number of the chunk in its ring, and `text` holds its bytes as UTF-8. A byte that is not UTF-8 becomes U+FFFD.
- A client that falls behind the ring goes on from the oldest chunk of the ring. The gap in `seq` shows what it missed. A new WebSocket gets the newest chunks again, so a page keeps the last `seq` that it showed, with its ring.
- A thread writes the blob of each `/stdio` of the client to the stdin of sclang. A write that waits for a busy sclang delays only that thread.
- A write that fails, as to a sclang that exited, adds the line `ERROR: cannot write to the stdin of sclang:` and the error to the stream `err`. So the page shows why an evaluation went nowhere.
- While no sclang runs, the bytes for its stdin go nowhere, and the bridge adds `ERROR: sclang is not running: nothing reads its stdin` to the stream `err`.

```mermaid
sequenceDiagram
  participant Page
  participant Bridge as Bridge
  participant Sclang as sclang
  Page->>Bridge: open the WebSocket
  Bridge-->>Page: the newest chunks of the ring, in /stdio
  Bridge->>Sclang: start, with a pipe for its stdin and sockets for its output
  Bridge-->>Page: /start with the pid
  Sclang->>Bridge: its output, through the sockets
  Bridge->>Bridge: each chunk goes to the ring, and to the output of the host
  Bridge-->>Page: the new chunks, in /stdio
  Page->>Bridge: /stdio with the code and a form feed
  Bridge->>Sclang: the bytes, on its stdin
  Sclang->>Bridge: -> and the result, on stdout
  Bridge-->>Page: /stdio with the chunk
```

## The channel of the language server

A bridge joins the LanguageServer quark in sclang to the client of the WebSocket. The messages of the language server travel in `/lsp`, outside the RPC, with no limit of size. `crates/bridge/src/lsp.rs` holds the channel.

- The configuration of the app has `lsp.enabled` and `lsp.port`, which [the app](app.md) describes. The CLI reads the same keys in `bridge.lsp` of `plugin.config.ts`, which [the plugins](plugins.md) describe. Both ports are 57132 by default.
- When the channel is on, the bridge binds a TCP listener on 127.0.0.1, at that port, before its WebSocket. On a busy port, the bridge runs without the channel, and logs the port.
- If its bridge has the channel, the host of a page gives it `lspPort`, in `window.__SCLANG_RPC__`. Without `lspPort`, the page starts no language client.
- sclang cannot listen on TCP, so it dials the bridge, at the first `lsp.start`, at the port that the page gives: its `lspPort`.
- The connection lives as long as the class library: a recompile closes it, and the next `lsp.start` dials again.
- The bridge keeps one connection of sclang. While it is open, the bridge closes every new connection at once. At a recompile, sclang closes its connection, then dials again. sclang does not see a connection that the bridge closes, so a new connection must not replace an open one.
- The client of the WebSocket is the client of the channel.
- Each `/lsp` of the client goes to sclang as it is, after its length in 4 bytes, big-endian, as sclang reads OSC over TCP. The JSON travels as a blob, because an OSC string becomes a Symbol in sclang, which sclang keeps until it exits.
- Until sclang connects, the bridge keeps the messages of the client in order. When the client goes, when another client takes its place, or when sclang stops, the bridge drops them.
- sclang writes the stream of the LanguageServer quark: `Content-Length`, a blank line, then the JSON. The bridge cuts the stream at each `Content-Length`, and sends each JSON to the client in `/lsp`. Without a client, it drops the message.
- A header without `Content-Length`, a header over 1,024 bytes or a message over 64 MiB ends the connection of sclang.
- When the connection of sclang ends, the bridge sends `/lsp/closed`. The page then starts a new language client.
- Without the channel, a `/lsp` of the client goes nowhere.

```mermaid
sequenceDiagram
  participant Page
  participant Bridge as Bridge
  participant Sclang as sclang
  Page->>Sclang: lsp.start, through the RPC
  Sclang->>Bridge: TCP connection to 127.0.0.1:lsp.port
  Sclang-->>Page: the capabilities of the server
  Page->>Bridge: /lsp with the JSON
  Bridge->>Sclang: /lsp ,b with the JSON, after its length
  Sclang->>Bridge: Content-Length, then the JSON
  Bridge-->>Page: /lsp with the JSON
  Note over Sclang: a recompile closes the connection
  Bridge-->>Page: /lsp/closed
```

Warning: while a bridge runs, any page open in the browser can connect to its WebSocket, from any site. The page can then start and stop sclang, and run code in sclang with `eval` or with `/stdio`, shell commands included. The bridge checks neither a token nor the `Origin` of the page. The page can also read the list and the files of the plugins of the app, from the bridge of the app. Any process of the machine can also connect to `lsp.port` before sclang does, because the channel has no token. That process then gets the messages of the page, and the language server stays off until the process disconnects and sclang recompiles.
