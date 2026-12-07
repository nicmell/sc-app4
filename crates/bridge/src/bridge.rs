//! The bridge between one WebSocket client and the UDP port of sclang, which the app links, and which
//! `crates/bridge-node` gives Node. `docs/bridge.md` holds its contract. `osc.rs` holds the messages of the
//! WebSocket, `lsp.rs` the channel of the language server, and `stdio.rs` the stdio of sclang, which only the app
//! gives the bridge.

use std::fmt;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::ws::rejection::WebSocketUpgradeRejection;
use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::{Request, State};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::json;
use socket2::{Domain, Protocol, Socket, Type};
use tokio::net::{TcpListener, UdpSocket};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, timeout, timeout_at};
use tower_http::services::ServeDir;

use crate::lsp::{self, ToClient};
use crate::osc::{self, FromClient};
use crate::stdio::{Chunk, Output, StdinWriter};

/// Close code of a client that another client replaced.
pub const CLOSE_REPLACED: u16 = 4002;

/// The time a client has to take the close frame of the bridge and answer it.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(5);

/// The time the tasks of a bridge have to end, once it stops.
const STOP_TIMEOUT: Duration = Duration::from_secs(1);

/// The longest message of the client: an LSP message of 64 MiB, with the start of the message `/lsp`.
const MAX_MESSAGE: usize = (64 << 20) + 1024;

// With the default buffers of macOS, a datagram stops at 9,216 bytes, and a busy receiver lost 7
// of 20 datagrams of 60,000 bytes. With these buffers, a datagram reaches the 65,507 bytes of
// IPv4, and the busy receiver lost none.
const SEND_BUFFER: usize = 65_536;
const RECEIVE_BUFFER: usize = 4 * 1024 * 1024;

/// What happens on the bridge, for its log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    ClientConnected,
    ClientClosed,
    Unreachable(SocketAddr),
    LspConnected,
    LspClosed,
    /// The language server sent something that the channel drops.
    LspInvalid(String),
    LspRefused,
    LspAcceptFailed(String),
    /// A message of the client whose blob does not fit the message: its address.
    BlobInvalid(&'static str),
}

impl fmt::Display for Event {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Event::ClientConnected => f.write_str("client connected"),
            Event::ClientClosed => f.write_str("client closed"),
            Event::Unreachable(sclang) => write!(f, "no sclang listens at {sclang}"),
            Event::LspConnected => f.write_str("sclang connected the language server"),
            Event::LspClosed => f.write_str("the connection of the language server closed"),
            Event::LspInvalid(what) => write!(f, "the language server sent {what}"),
            Event::LspRefused => f.write_str("closed a second connection of the language server, while sclang is connected"),
            Event::LspAcceptFailed(error) => write!(f, "cannot accept a connection of the language server: {error}"),
            Event::BlobInvalid(address) => write!(f, "dropped a {address} whose blob does not fit the message"),
        }
    }
}

/// Close code of a client when the bridge stops.
pub(crate) const CLOSE_STOPPED: u16 = 1001;

/// A running bridge, which `stop` ends, and the end of the runtime that started it too. A bridge dropped without
/// `stop` keeps running.
pub struct Bridge {
    pub port: u16,
    shared: Arc<Shared>,
    /// The task of the server, which owns the listener of the WebSocket, and the task of the listener of the language
    /// server.
    tasks: Vec<JoinHandle<()>>,
}

impl Bridge {
    /// Stops the bridge: closes its clients with 1001, closes the connection of sclang to the language server, and
    /// closes the listeners. It returns once its tasks end, or after `STOP_TIMEOUT`.
    pub async fn stop(self) {
        self.shared.stopping.send_replace(true);
        let deadline = Instant::now() + STOP_TIMEOUT;
        for mut task in self.tasks {
            // The graceful shutdown of the server waits for each HTTP connection, and a client that reads no more of
            // its answer holds one forever. The server closed its listener already.
            if timeout_at(deadline, &mut task).await.is_err() {
                task.abort();
                let _ = task.await;
            }
        }
    }
}

/// Resolves once the bridge of `stopping` stops.
pub(crate) async fn stopped(stopping: &mut watch::Receiver<bool>) {
    // The sender lives in `Shared`, which a `Bridge` holds until `stop`: without the sender, no stop can come.
    if stopping.wait_for(|stopping| *stopping).await.is_err() {
        std::future::pending::<()>().await;
    }
}

/// The stdio of sclang: its output, which the bridge sends to the client, and the writer of its stdin.
pub struct Stdio {
    pub output: Arc<Output>,
    pub stdin: StdinWriter,
}

/// What a bridge serves.
pub struct Options {
    /// The listener of the WebSocket, which the host binds on 127.0.0.1.
    pub listener: std::net::TcpListener,
    /// The UDP address of sclang, such as "127.0.0.1:57120".
    pub sclang: String,
    /// The routes of the host, without a fallback, which the server of the bridge answers too.
    pub routes: Router,
    /// The listener where sclang dials the language server, for the channel of the language server.
    pub lsp: Option<std::net::TcpListener>,
    /// The stdio of sclang, which the bridge then carries.
    pub stdio: Option<Stdio>,
    /// A folder that the server answers to `GET` and `HEAD` without an upgrade, such as the built page of a plugin.
    pub files: Option<PathBuf>,
}

/// Starts a bridge between a client on the WebSocket of `options.listener` and sclang at the UDP
/// address `options.sclang`. The same server answers the routes of the host, and the files of `files`.
/// With `lsp`, it carries the channel of the language server in the messages `/lsp`. With `stdio`, it sends the
/// output of sclang to the client, and writes each `/stdio` of the client to the stdin of sclang.
pub async fn start(options: Options, on_event: impl Fn(Event) + Send + Sync + 'static) -> io::Result<Bridge> {
    let Options { listener, sclang, routes, lsp, stdio, files } = options;
    let sclang = tokio::net::lookup_host(&sclang)
        .await?
        .find(SocketAddr::is_ipv4)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, format!("{sclang} has no IPv4 address")))?;
    listener.set_nonblocking(true)?;
    let ws = TcpListener::from_std(listener)?;
    let port = ws.local_addr()?.port();
    let on_event: Arc<dyn Fn(Event) + Send + Sync> = Arc::new(on_event);
    let stopping = watch::Sender::new(false);
    let mut tasks = Vec::new();
    let lsp = match lsp {
        Some(listener) => {
            listener.set_nonblocking(true)?;
            let (channel, accepting) = lsp::Channel::start(TcpListener::from_std(listener)?, on_event.clone(), stopping.subscribe());
            tasks.push(accepting);
            Some(channel)
        }
        None => None,
    };
    let mut shutdown = stopping.subscribe();
    let files = files.map(ServeDir::new);
    let shared = Arc::new(Shared { sclang, on_event, client: Mutex::default(), lsp, stdio, files, stopping });
    let router = Router::new().fallback(upgrade).with_state(shared.clone()).merge(routes);
    // The graceful shutdown waits for the HTTP connections, but a WebSocket runs in a task of its own after its
    // upgrade: each such task stops itself.
    let serve = axum::serve(ws, router).with_graceful_shutdown(async move { stopped(&mut shutdown).await });
    tasks.push(tokio::spawn(async move {
        let _ = serve.await;
    }));
    Ok(Bridge { port, shared, tasks })
}

struct Shared {
    sclang: SocketAddr,
    on_event: Arc<dyn Fn(Event) + Send + Sync>,
    client: Mutex<Client>,
    lsp: Option<Arc<lsp::Channel>>,
    stdio: Option<Stdio>,
    files: Option<ServeDir>,
    /// True once `Bridge::stop` runs.
    stopping: watch::Sender<bool>,
}

/// The current client, by id, and the signal that closes it when another client replaces it.
#[derive(Default)]
struct Client {
    last_id: u64,
    current: Option<(u64, oneshot::Sender<()>)>,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, Client> {
        self.client.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn emit(&self, event: Event) {
        (self.on_event)(event);
    }

    /// Makes a new client the current one, and signals the one before it.
    fn register(&self, replaced: oneshot::Sender<()>) -> u64 {
        let mut client = self.lock();
        client.last_id += 1;
        let id = client.last_id;
        if let Some((_, old)) = client.current.replace((id, replaced)) {
            let _ = old.send(());
        }
        id
    }

    /// Ends the client `id`, and its place in the channel of the language server, `lsp_id`.
    fn leave(&self, id: u64, lsp_id: Option<u64>) {
        if let (Some(channel), Some(lsp_id)) = (&self.lsp, lsp_id) {
            channel.detach(lsp_id);
        }
        let mut client = self.lock();
        if client.current.as_ref().is_some_and(|(current, _)| *current == id) {
            client.current = None;
            drop(client);
            self.emit(Event::ClientClosed);
        }
    }

    fn unreachable(&self) -> Message {
        self.emit(Event::Unreachable(self.sclang));
        let line = json!({ "jsonrpc": "2.0", "method": "unreachable", "params": { "message": format!("no sclang listens at {}", self.sclang) } });
        Message::Binary(osc::with_blob("/rpc", format!("{line}\n").as_bytes()))
    }
}

/// A UDP socket connected to `sclang`, with the buffers above.
fn connect_udp(sclang: SocketAddr) -> io::Result<UdpSocket> {
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    socket.set_send_buffer_size(SEND_BUFFER)?;
    socket.set_recv_buffer_size(RECEIVE_BUFFER)?;
    socket.set_nonblocking(true)?;
    socket.bind(&SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0)).into())?;
    socket.connect(&sclang.into())?;
    UdpSocket::from_std(socket.into())
}

/// The WebSocket, at any path that is not a route of the host. Without an upgrade, a `GET` or a `HEAD` gets a file of
/// `files`, and every other request 426.
async fn upgrade(
    State(shared): State<Arc<Shared>>,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
    request: Request,
) -> Response {
    if let Ok(upgrade) = upgrade {
        // By default, a frame stops at 16 MiB, and a browser sends each message as one frame.
        let upgrade = upgrade.max_message_size(MAX_MESSAGE).max_frame_size(MAX_MESSAGE);
        return upgrade.on_upgrade(move |socket| serve_client(shared, socket));
    }
    match &shared.files {
        Some(files) if request.method() == Method::GET || request.method() == Method::HEAD => {
            let Ok(mut response) = files.clone().try_call(request).await else {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            };
            response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            response.map(Body::new)
        }
        _ => StatusCode::UPGRADE_REQUIRED.into_response(),
    }
}

async fn serve_client(shared: Arc<Shared>, mut socket: WebSocket) {
    let udp = match connect_udp(shared.sclang) {
        Ok(udp) => udp,
        Err(error) => return close(&mut socket, 1011, &format!("cannot open a UDP socket: {error}")).await,
    };
    let mut stopping = shared.stopping.subscribe();
    let (replaced, mut replacement) = oneshot::channel();
    let id = shared.register(replaced);
    shared.emit(Event::ClientConnected);
    let (lsp_id, mut lsp_events) = shared.lsp.as_ref().map(|channel| channel.attach()).unzip();
    // Subscribe before `recent`: a chunk between the two would otherwise wait for the next chunk.
    let mut changes = shared.stdio.as_ref().map(|stdio| stdio.output.subscribe());
    let mut cursor = 0;
    let mut datagram = vec![0; 65_536];
    if let Some(stdio) = &shared.stdio
        && !send_chunks(&mut socket, stdio.output.recent(REPLAY_SIZE), &mut cursor).await
    {
        return shared.leave(id, lsp_id);
    }
    loop {
        tokio::select! {
            message = socket.recv() => {
                let bytes = match message {
                    Some(Ok(Message::Binary(bytes))) => bytes,
                    Some(Ok(Message::Text(text))) => Bytes::copy_from_slice(text.as_str().as_bytes()),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                };
                match osc::from_client(&bytes) {
                    FromClient::Stdio(blob) => {
                        if let Some(stdio) = &shared.stdio {
                            stdio.stdin.write(blob.to_vec());
                        }
                    }
                    FromClient::Lsp => {
                        if let (Some(channel), Some(lsp_id)) = (&shared.lsp, lsp_id) {
                            channel.to_sclang(lsp_id, &bytes);
                        }
                    }
                    FromClient::Invalid(address) => shared.emit(Event::BlobInvalid(address)),
                    // macOS reports the ICMP of a closed port to the next send or receive.
                    FromClient::Other => {
                        if let Err(error) = udp.send(&bytes).await
                            && error.kind() == io::ErrorKind::ConnectionRefused
                            && socket.send(shared.unreachable()).await.is_err()
                        {
                            break;
                        }
                    }
                }
            }
            received = udp.recv(&mut datagram) => {
                let message = match received {
                    Ok(size) => Message::Binary(osc::with_blob("/rpc", &datagram[..size])),
                    Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => shared.unreachable(),
                    Err(_) => break,
                };
                if socket.send(message).await.is_err() {
                    break;
                }
            }
            changed = output_changed(&mut changes) => {
                let Some(stdio) = shared.stdio.as_ref().filter(|_| changed) else {
                    changes = None;
                    continue;
                };
                if !send_chunks(&mut socket, stdio.output.since(cursor), &mut cursor).await {
                    break;
                }
            }
            event = lsp_event(&mut lsp_events) => {
                let message = match event {
                    Some(ToClient::Message(body)) => osc::with_blob("/lsp", &body),
                    Some(ToClient::SclangGone) => osc::without_arguments("/lsp/closed"),
                    // The channel took another client, which replaces this one.
                    None => {
                        lsp_events = None;
                        continue;
                    }
                };
                if socket.send(Message::Binary(message)).await.is_err() {
                    break;
                }
            }
            _ = &mut replacement => {
                close(&mut socket, CLOSE_REPLACED, "another client connected").await;
                break;
            }
            () = stopped(&mut stopping) => {
                close(&mut socket, CLOSE_STOPPED, "the bridge stopped").await;
                break;
            }
        }
    }
    shared.leave(id, lsp_id);
}

/// Whether the output of sclang has new chunks: false once the output is gone. Without stdio, it never resolves.
async fn output_changed(changes: &mut Option<watch::Receiver<u64>>) -> bool {
    match changes {
        Some(changes) => changes.changed().await.is_ok(),
        None => std::future::pending().await,
    }
}

/// The next message of the channel of the language server for this client. Without the channel, it never resolves.
async fn lsp_event(events: &mut Option<mpsc::UnboundedReceiver<ToClient>>) -> Option<ToClient> {
    match events {
        Some(events) => events.recv().await,
        None => std::future::pending().await,
    }
}

/// The size from which the lines of `/stdio` that the bridge gathered go to the client.
const LINES_SIZE: usize = 65_536;

/// The most bytes of output that a new client gets, the newest ones.
const REPLAY_SIZE: usize = 256 * 1024;

/// Sends each chunk to the client as a line of the message `/stdio`, the lines of many chunks in one message, and moves
/// `cursor` past the chunks. False when the client is gone.
async fn send_chunks(socket: &mut WebSocket, chunks: Vec<Chunk>, cursor: &mut u64) -> bool {
    let mut lines = Vec::new();
    for chunk in chunks {
        *cursor = chunk.seq + 1;
        let line = json!({ "stream": chunk.stream.name(), "seq": chunk.seq, "text": String::from_utf8_lossy(&chunk.bytes) });
        lines.extend_from_slice(format!("{line}\n").as_bytes());
        if lines.len() >= LINES_SIZE && socket.send(Message::Binary(osc::with_blob("/stdio", &std::mem::take(&mut lines)))).await.is_err() {
            return false;
        }
    }
    lines.is_empty() || socket.send(Message::Binary(osc::with_blob("/stdio", &lines))).await.is_ok()
}

/// Sends a close frame, and waits for the answer of the client or the end of the connection, within `CLOSE_TIMEOUT`.
pub(crate) async fn close(socket: &mut WebSocket, code: u16, reason: &str) {
    let frame = CloseFrame { code, reason: Utf8Bytes::from(reason) };
    let _ = timeout(CLOSE_TIMEOUT, async {
        // A client that reads nothing more blocks the send.
        if socket.send(Message::Close(Some(frame))).await.is_err() {
            return;
        }
        while let Some(Ok(message)) = socket.recv().await {
            if let Message::Close(_) = message {
                break;
            }
        }
    })
    .await;
}

#[cfg(test)]
mod tests {
    use futures_util::{SinkExt, StreamExt};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::mpsc::{self, UnboundedReceiver};
    use tokio_tungstenite::tungstenite::Message as WsMessage;
    use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

    use super::*;
    use crate::osc::{Argument, decode};
    use crate::stdio::Stream;

    const WAIT: Duration = Duration::from_secs(5);

    type Client = WebSocketStream<MaybeTlsStream<TcpStream>>;

    struct Bench {
        bridge: Bridge,
        events: UnboundedReceiver<Event>,
    }

    /// A fake sclang: a UDP socket on 127.0.0.1 that can send datagrams of 64 KB.
    fn fake_sclang() -> UdpSocket {
        let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).unwrap();
        socket.set_send_buffer_size(SEND_BUFFER).unwrap();
        socket.set_nonblocking(true).unwrap();
        socket.bind(&SocketAddr::from((Ipv4Addr::LOCALHOST, 0)).into()).unwrap();
        UdpSocket::from_std(socket.into()).unwrap()
    }

    /// The options of a bridge on a free port of 127.0.0.1, for sclang at the UDP port `sclang`.
    fn options(sclang: u16, routes: Router) -> Options {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        Options { listener, sclang: format!("127.0.0.1:{sclang}"), routes, lsp: None, stdio: None, files: None }
    }

    async fn started(sclang: u16) -> Bench {
        started_with(options(sclang, Router::new())).await
    }

    async fn started_with(options: Options) -> Bench {
        let (tx, events) = mpsc::unbounded_channel();
        let bridge = start(options, move |event| drop(tx.send(event))).await.unwrap();
        Bench { bridge, events }
    }

    /// The bytes that a fake stdin of sclang got.
    #[derive(Clone, Default)]
    struct Written(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for Written {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    /// A bridge with stdio, whose output holds `chunks` of stdout, and whose stdin is `stdin`.
    async fn started_stdio(sclang: u16, chunks: &[&str], stdin: impl std::io::Write + Send + 'static) -> (Bench, Arc<Output>) {
        let output = Output::new();
        for chunk in chunks {
            output.push(Stream::Out, Bytes::copy_from_slice(chunk.as_bytes()));
        }
        let stdio = Stdio { output: output.clone(), stdin: StdinWriter::spawn(stdin, |_| {}) };
        (started_with(Options { stdio: Some(stdio), ..options(sclang, Router::new()) }).await, output)
    }

    /// The chunks of the next `count` lines of `/stdio`, which must come in whole lines, and the number of messages
    /// that held them.
    async fn stdio_chunks(client: &mut Client, count: usize) -> (Vec<serde_json::Value>, usize) {
        let (mut chunks, mut messages) = (Vec::new(), 0);
        while chunks.len() < count {
            let lines = blob(client, "/stdio").await;
            messages += 1;
            assert!(lines.ends_with(b"\n"), "a message that cuts a line");
            for line in lines.split(|byte| *byte == b'\n').filter(|line| !line.is_empty()) {
                chunks.push(serde_json::from_slice(line).unwrap());
            }
        }
        assert_eq!(chunks.len(), count, "more chunks than asked");
        (chunks, messages)
    }

    /// The whole HTTP answer of the bridge on `port` to a GET of `path`, sent as it is.
    async fn get(port: u16, path: &str) -> String {
        request(port, "GET", path, "").await
    }

    /// The whole HTTP answer of the bridge on `port` to `method` on `path`, with the header lines `headers`.
    async fn request(port: u16, method: &str, path: &str, headers: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let request = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n{headers}\r\n");
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        timeout(WAIT, stream.read_to_string(&mut response)).await.unwrap().unwrap();
        response
    }

    /// A page in a temporary folder, with `index.html` and `static/app.js`, next to a `secret.txt` that no answer may
    /// hold. Returns the temporary folder: the page is its `page`.
    fn page(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("sc-app-bridge-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("page/static")).unwrap();
        std::fs::write(dir.join("page/index.html"), "<p>the page</p>").unwrap();
        std::fs::write(dir.join("page/static/app.js"), "export {};\n").unwrap();
        std::fs::write(dir.join("secret.txt"), "the secret").unwrap();
        dir
    }

    impl Bench {
        async fn next(&mut self, wanted: Event) {
            loop {
                let event = timeout(WAIT, self.events.recv()).await.expect("an event").expect("the bridge runs");
                if event == wanted {
                    return;
                }
            }
        }

        /// A client that the bridge accepted.
        async fn client(&mut self) -> Client {
            let (client, _) = connect_async(format!("ws://127.0.0.1:{}/", self.bridge.port)).await.unwrap();
            self.next(Event::ClientConnected).await;
            client
        }
    }

    async fn binary(client: &mut Client) -> Bytes {
        match timeout(WAIT, client.next()).await.expect("a message") {
            Some(Ok(WsMessage::Binary(bytes))) => bytes,
            other => panic!("not a binary message: {other:?}"),
        }
    }

    /// The blob of the next message, which must be `address ,b`.
    async fn blob(client: &mut Client, address: &str) -> Vec<u8> {
        match decode(&binary(client).await) {
            (got, Argument::Blob(blob)) if got == address => blob,
            other => panic!("not {address} ,b: {other:?}"),
        }
    }

    async fn close_code(client: &mut Client) -> u16 {
        match timeout(WAIT, client.next()).await.expect("a close frame") {
            Some(Ok(WsMessage::Close(Some(frame)))) => frame.code.into(),
            other => panic!("not a close frame: {other:?}"),
        }
    }

    async fn datagram(sclang: &UdpSocket) -> (Vec<u8>, SocketAddr) {
        let mut buffer = vec![0; 65_536];
        let (size, from) = timeout(WAIT, sclang.recv_from(&mut buffer)).await.expect("a datagram").unwrap();
        buffer.truncate(size);
        (buffer, from)
    }

    #[tokio::test]
    async fn the_bridge_passes_datagrams_both_ways() {
        let sclang = fake_sclang();
        let mut b = started(sclang.local_addr().unwrap().port()).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(&b"to sclang"[..])).await.unwrap();
        let (request, from) = datagram(&sclang).await;
        assert_eq!(request, b"to sclang");
        sclang.send_to(b"from sclang\n", from).await.unwrap();
        assert_eq!(blob(&mut client, "/rpc").await, b"from sclang\n");
    }

    #[tokio::test]
    async fn a_datagram_of_65000_bytes_passes_whole_both_ways() {
        let sclang = fake_sclang();
        let mut b = started(sclang.local_addr().unwrap().port()).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(vec![65; 65_000])).await.unwrap();
        let (request, from) = datagram(&sclang).await;
        assert_eq!(request.len(), 65_000);
        sclang.send_to(&[66; 65_000], from).await.unwrap();
        assert_eq!(blob(&mut client, "/rpc").await, [66; 65_000]);
    }

    #[tokio::test]
    async fn a_port_where_nothing_listens_gives_unreachable() {
        let port = fake_sclang().local_addr().unwrap().port();
        let mut b = started(port).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(&b"to nobody"[..])).await.unwrap();
        let line: serde_json::Value = serde_json::from_slice(&blob(&mut client, "/rpc").await).unwrap();
        let message = format!("no sclang listens at 127.0.0.1:{port}");
        assert_eq!(line, json!({ "jsonrpc": "2.0", "method": "unreachable", "params": { "message": message } }));
        b.next(Event::Unreachable(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))).await;
    }

    #[tokio::test]
    async fn plain_http_gets_426() {
        let b = started(57_999).await;
        let response = get(b.bridge.port, "/").await;
        assert!(response.starts_with("HTTP/1.1 426"), "{response}");
    }

    #[tokio::test]
    async fn with_files_slash_gives_index_html_and_a_file_comes_with_its_type_and_no_cache() {
        let dir = page("get");
        let b = started_with(Options { files: Some(dir.join("page")), ..options(57_999, Router::new()) }).await;
        let index = get(b.bridge.port, "/").await;
        assert!(index.starts_with("HTTP/1.1 200") && index.ends_with("\r\n\r\n<p>the page</p>"), "{index}");
        let script = get(b.bridge.port, "/static/app.js").await.to_lowercase();
        assert!(script.starts_with("http/1.1 200"), "{script}");
        for header in ["content-type: text/javascript", "cache-control: no-cache"] {
            assert!(script.contains(header), "{header}: {script}");
        }
        let head = request(b.bridge.port, "HEAD", "/static/app.js", "").await;
        assert!(head.starts_with("HTTP/1.1 200") && head.ends_with("\r\n\r\n"), "{head}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn with_files_a_file_that_did_not_change_gets_304() {
        let dir = page("304");
        let b = started_with(Options { files: Some(dir.join("page")), ..options(57_999, Router::new()) }).await;
        let first = get(b.bridge.port, "/static/app.js").await;
        let modified = first.lines().find_map(|line| line.strip_prefix("last-modified: ")).expect("a Last-Modified").to_owned();
        let second = request(b.bridge.port, "GET", "/static/app.js", &format!("If-Modified-Since: {modified}\r\n")).await;
        assert!(second.starts_with("HTTP/1.1 304"), "{second}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn with_files_a_path_outside_the_folder_or_a_missing_file_gets_404_and_a_post_gets_426() {
        let dir = page("outside");
        let b = started_with(Options { files: Some(dir.join("page")), ..options(57_999, Router::new()) }).await;
        for path in ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2Fsecret.txt", "/static/..%2F..%2Fsecret.txt", "/missing.js"] {
            let response = get(b.bridge.port, path).await;
            assert!(response.starts_with("HTTP/1.1 404"), "{path}: {response}");
            assert!(!response.contains("the secret"), "{path}: {response}");
        }
        let response = request(b.bridge.port, "POST", "/", "Content-Length: 0\r\n").await;
        assert!(response.starts_with("HTTP/1.1 426"), "{response}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_route_of_the_host_answers_and_a_plain_request_elsewhere_gets_426() {
        let routes = Router::new().route("/host", axum::routing::get(|| async { "from the host" }));
        let b = started_with(options(57_999, routes)).await;
        let response = get(b.bridge.port, "/host").await;
        assert!(response.starts_with("HTTP/1.1 200") && response.ends_with("\r\n\r\nfrom the host"), "{response}");
        let response = get(b.bridge.port, "/elsewhere").await;
        assert!(response.starts_with("HTTP/1.1 426"), "{response}");
    }

    #[tokio::test]
    async fn an_upgrade_at_another_path_is_the_websocket_of_the_rpc() {
        let sclang = fake_sclang();
        let lsp = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut b = started_with(Options { lsp: Some(lsp), ..options(sclang.local_addr().unwrap().port(), Router::new()) }).await;
        for path in ["/a/b", "/lsp"] {
            let (mut client, _) = connect_async(format!("ws://127.0.0.1:{}{path}", b.bridge.port)).await.unwrap();
            b.next(Event::ClientConnected).await;
            client.send(WsMessage::binary(path.as_bytes())).await.unwrap();
            assert_eq!(datagram(&sclang).await.0, path.as_bytes());
        }
    }

    #[tokio::test]
    async fn stop_closes_the_client_with_1001_and_the_connection_of_sclang_to_the_language_server() {
        let sclang = fake_sclang();
        let lsp = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let lsp_port = lsp.local_addr().unwrap().port();
        let mut b = started_with(Options { lsp: Some(lsp), ..options(sclang.local_addr().unwrap().port(), Router::new()) }).await;
        let mut client = b.client().await;
        let mut language_server = TcpStream::connect(("127.0.0.1", lsp_port)).await.unwrap();
        b.next(Event::LspConnected).await;
        b.bridge.stop().await;
        assert_eq!(close_code(&mut client).await, CLOSE_STOPPED);
        let mut byte = [0; 1];
        assert_eq!(timeout(WAIT, language_server.read(&mut byte)).await.expect("the end of the connection").unwrap(), 0);
    }

    #[tokio::test]
    async fn stop_returns_while_a_client_does_not_read_its_answer() {
        let answer = vec![b'a'; 16 << 20];
        let routes = Router::new().route("/large", axum::routing::get(move || async move { answer.clone() }));
        let b = started_with(options(57_999, routes)).await;
        let mut stream = TcpStream::connect(("127.0.0.1", b.bridge.port)).await.unwrap();
        stream.write_all(b"GET /large HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").await.unwrap();
        // The start of the answer shows that the server writes it. Then the client reads no more.
        let mut start = [0; 12];
        timeout(WAIT, stream.read_exact(&mut start)).await.unwrap().unwrap();
        assert_eq!(&start, b"HTTP/1.1 200");
        let port = b.bridge.port;
        timeout(WAIT, b.bridge.stop()).await.expect("stop returns");
        std::net::TcpListener::bind(("127.0.0.1", port)).expect("the port of the WebSocket is free");
    }

    #[tokio::test]
    async fn stop_closes_the_connection_of_a_sclang_that_reads_no_more() {
        let lsp = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let lsp_port = lsp.local_addr().unwrap().port();
        let mut b = started_with(Options { lsp: Some(lsp), ..options(57_999, Router::new()) }).await;
        let mut sclang = TcpStream::connect(("127.0.0.1", lsp_port)).await.unwrap();
        b.next(Event::LspConnected).await;
        let mut page = b.client().await;
        // The buffers of a TCP connection of macOS hold 8 MB at most, so the writer of the bridge blocks.
        page.send(WsMessage::binary(osc::with_blob("/lsp", &vec![b'a'; 12 << 20]))).await.unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        b.bridge.stop().await;
        // A connection that the bridge closed answers a write with a reset.
        let reset = timeout(WAIT, async {
            while sclang.write_all(&[0; 65_536]).await.is_ok() {}
        });
        assert!(reset.await.is_ok(), "the connection of sclang is still open");
    }

    #[tokio::test]
    async fn right_after_stop_both_ports_bind_again_while_a_client_closes() {
        let sclang = fake_sclang();
        let lsp = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let lsp_port = lsp.local_addr().unwrap().port();
        let mut b = started_with(Options { lsp: Some(lsp), ..options(sclang.local_addr().unwrap().port(), Router::new()) }).await;
        let _client = b.client().await;
        let port = b.bridge.port;
        b.bridge.stop().await;
        std::net::TcpListener::bind(("127.0.0.1", port)).expect("the port of the WebSocket is free");
        std::net::TcpListener::bind(("127.0.0.1", lsp_port)).expect("the port of the language server is free");
    }

    #[tokio::test]
    async fn a_host_of_sclang_without_an_ipv4_address_stops_the_start() {
        let options = Options { sclang: "[::1]:57120".into(), ..options(0, Router::new()) };
        let error = start(options, |_| {}).await.err().expect("an error");
        assert_eq!(error.to_string(), "[::1]:57120 has no IPv4 address");
    }

    #[tokio::test]
    async fn a_client_whose_udp_socket_does_not_open_here_on_port_0_gets_1011() {
        let b = started(0).await;
        let (mut client, _) = connect_async(format!("ws://127.0.0.1:{}/", b.bridge.port)).await.unwrap();
        assert_eq!(close_code(&mut client).await, 1011);
    }

    #[tokio::test]
    async fn a_new_client_replaces_the_old_one_which_is_closed_with_4002() {
        let sclang = fake_sclang();
        let mut b = started(sclang.local_addr().unwrap().port()).await;
        let mut first = b.client().await;
        let mut second = b.client().await;
        assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
        second.send(WsMessage::binary(&b"x"[..])).await.unwrap();
        let (_, from) = datagram(&sclang).await;
        sclang.send_to(b"y\n", from).await.unwrap();
        assert_eq!(blob(&mut second, "/rpc").await, b"y\n");
    }

    #[tokio::test]
    async fn a_client_gets_the_ring_then_each_new_chunk_in_stdio() {
        let sclang = fake_sclang();
        let (mut b, output) = started_stdio(sclang.local_addr().unwrap().port(), &["compiling\n"], Written::default()).await;
        output.push(Stream::Err, Bytes::from_static(b"warning \xff\n"));
        let mut client = b.client().await;
        let ring = [json!({ "stream": "out", "seq": 0, "text": "compiling\n" }), json!({ "stream": "err", "seq": 1, "text": "warning \u{fffd}\n" })];
        assert_eq!(stdio_chunks(&mut client, 2).await.0, ring);
        output.push(Stream::Out, Bytes::from_static(b"-> 3\n"));
        assert_eq!(stdio_chunks(&mut client, 1).await.0, [json!({ "stream": "out", "seq": 2, "text": "-> 3\n" })]);
    }

    #[tokio::test]
    async fn a_ring_of_small_chunks_comes_in_few_messages() {
        let sclang = fake_sclang();
        let lines: Vec<String> = (0..10_000).map(|i| format!("{i}\n")).collect();
        let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
        let (mut b, _) = started_stdio(sclang.local_addr().unwrap().port(), &lines, Written::default()).await;
        let mut client = b.client().await;
        let (chunks, messages) = stdio_chunks(&mut client, 10_000).await;
        assert!(chunks.iter().enumerate().all(|(i, chunk)| chunk["seq"] == i && chunk["text"] == format!("{i}\n")));
        assert!(messages < 30, "{messages} messages");
    }

    #[tokio::test]
    async fn a_new_client_gets_the_ring_again() {
        let sclang = fake_sclang();
        let (mut b, _) = started_stdio(sclang.local_addr().unwrap().port(), &["banner\n"], Written::default()).await;
        let mut first = b.client().await;
        assert_eq!(stdio_chunks(&mut first, 1).await.0[0]["seq"], 0);
        let mut second = b.client().await;
        assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
        assert_eq!(stdio_chunks(&mut second, 1).await.0, [json!({ "stream": "out", "seq": 0, "text": "banner\n" })]);
    }

    #[tokio::test]
    async fn stdio_goes_to_the_stdin_of_sclang_and_not_to_udp() {
        let sclang = fake_sclang();
        let written = Written::default();
        let (mut b, _) = started_stdio(sclang.local_addr().unwrap().port(), &[], written.clone()).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(osc::with_blob("/stdio", "1 + 2\x0c é".as_bytes()))).await.unwrap();
        let mut short = osc::with_blob("/stdio", b"abcd").to_vec();
        short.truncate(short.len() - 4);
        client.send(WsMessage::binary(short)).await.unwrap();
        b.next(Event::BlobInvalid("/stdio")).await;
        client.send(WsMessage::binary(&b"to sclang"[..])).await.unwrap();
        assert_eq!(datagram(&sclang).await.0, b"to sclang");
        let wanted = "1 + 2\x0c é".as_bytes();
        let written_in_time = timeout(WAIT, async {
            while *written.0.lock().unwrap() != wanted {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        });
        assert!(written_in_time.await.is_ok(), "{:?}", written.0.lock().unwrap());
    }

    #[tokio::test]
    async fn a_stdin_that_sclang_does_not_read_delays_no_request() {
        let sclang = fake_sclang();
        // Nothing reads this pipe, so the writer blocks once the pipe is full.
        let (_unread, pipe) = std::io::pipe().unwrap();
        let (mut b, _) = started_stdio(sclang.local_addr().unwrap().port(), &[], pipe).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(osc::with_blob("/stdio", &[b'a'; 200_000]))).await.unwrap();
        client.send(WsMessage::binary(&b"to sclang"[..])).await.unwrap();
        assert_eq!(datagram(&sclang).await.0, b"to sclang");
    }

    #[tokio::test]
    async fn without_stdio_and_the_channel_stdio_and_lsp_go_nowhere_and_no_chunk_comes() {
        let sclang = fake_sclang();
        let mut b = started(sclang.local_addr().unwrap().port()).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(osc::with_blob("/stdio", b"x"))).await.unwrap();
        client.send(WsMessage::binary(osc::with_blob("/lsp", b"{}"))).await.unwrap();
        client.send(WsMessage::binary(&b"to sclang"[..])).await.unwrap();
        let (request, from) = datagram(&sclang).await;
        assert_eq!(request, b"to sclang");
        sclang.send_to(b"from sclang\n", from).await.unwrap();
        assert_eq!(blob(&mut client, "/rpc").await, b"from sclang\n");
    }
}
