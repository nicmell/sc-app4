//! The bridge between one WebSocket client and the UDP port of sclang. `src/bridge.ts` of the
//! sclang-rpc-bridge package is the same bridge in Node, and `docs/bridge.md` holds the contract that
//! both follow. `lsp.rs` holds the channel of the language server of this bridge, and `stdio.rs` the
//! stdio of sclang, which only this bridge carries.

use std::fmt;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::ws::rejection::WebSocketUpgradeRejection;
use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use serde_json::json;
use socket2::{Domain, Protocol, Socket, Type};
use tokio::net::{TcpListener, UdpSocket};
use tokio::sync::{oneshot, watch};
use tokio::time::timeout;

use crate::stdio::{Chunk, Output, StdinWriter};
use crate::{lsp, plugins};

/// Close code of a client that another client replaced.
pub const CLOSE_REPLACED: u16 = 4002;

/// The time a client has to answer the close frame of the bridge.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(5);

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
    /// A `/stdio/send` whose blob does not fit the message.
    StdioInvalid,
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
            Event::StdioInvalid => f.write_str("dropped a /stdio/send whose blob does not fit the message"),
        }
    }
}

/// A running bridge, which stops with the runtime that started it.
pub struct Bridge {
    pub port: u16,
}

/// The stdio of sclang: its output, which the bridge sends to the client, and the writer of its stdin.
pub struct Stdio {
    pub output: Arc<Output>,
    pub stdin: StdinWriter,
}

/// Starts a bridge between a client on the WebSocket at 127.0.0.1:`port` and sclang at the UDP
/// address `sclang`, such as "127.0.0.1:57120". Port 0 picks a free port for the WebSocket. The same
/// server answers `GET /plugins/` with the list of the plugins of the folder `plugins`, which it
/// makes here, and `GET /plugins/<path>` with their files. With `lsp`, the listener where sclang
/// dials the language server, it serves the channel of the language server at `/lsp`. With `stdio`,
/// it sends the output of sclang to the client, and writes each `/stdio/send` of the client to the
/// stdin of sclang.
pub async fn start(
    sclang: &str,
    port: u16,
    plugins: PathBuf,
    lsp: Option<std::net::TcpListener>,
    stdio: Option<Stdio>,
    on_event: impl Fn(Event) + Send + Sync + 'static,
) -> io::Result<Bridge> {
    let sclang = tokio::net::lookup_host(sclang)
        .await?
        .find(SocketAddr::is_ipv4)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, format!("{sclang} has no IPv4 address")))?;
    let ws = TcpListener::bind(("127.0.0.1", port)).await?;
    let bridge = Bridge { port: ws.local_addr()?.port() };
    let catalog = plugins::list(&plugins, &format!("http://127.0.0.1:{}/plugins/", bridge.port)).to_string();
    let on_event: Arc<dyn Fn(Event) + Send + Sync> = Arc::new(on_event);
    let lsp = match lsp {
        Some(listener) => {
            listener.set_nonblocking(true)?;
            Some(lsp::Channel::start(TcpListener::from_std(listener)?, on_event.clone()))
        }
        None => None,
    };
    let shared = Arc::new(Shared { sclang, plugins, catalog, on_event, client: Mutex::default(), lsp, stdio });
    let router = Router::new()
        .route("/plugins/", get(plugin_list))
        .route("/plugins/{*path}", get(plugin_file))
        .route("/lsp", get(lsp_upgrade))
        .fallback(upgrade)
        .with_state(shared);
    tokio::spawn(async move { axum::serve(ws, router).await });
    Ok(bridge)
}

struct Shared {
    sclang: SocketAddr,
    plugins: PathBuf,
    /// The list of the plugins as JSON, which `start` made: a new plugin needs a new start.
    catalog: String,
    on_event: Arc<dyn Fn(Event) + Send + Sync>,
    client: Mutex<Client>,
    lsp: Option<Arc<lsp::Channel>>,
    stdio: Option<Stdio>,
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

    fn unregister(&self, id: u64) {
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
        Message::Binary(Bytes::from(format!("{line}\n")))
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

/// The list of the plugins, which `start` made. The page of the app has another origin, so the answer allows it.
async fn plugin_list(State(shared): State<Arc<Shared>>) -> Response {
    let headers = [
        (header::CONTENT_TYPE, "application/json"),
        (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
        (header::CACHE_CONTROL, "no-cache"),
    ];
    (headers, shared.catalog.clone()).into_response()
}

/// A file of the plugins folder. The page of the app has another origin, so every answer allows it.
async fn plugin_file(State(shared): State<Arc<Shared>>, Path(path): Path<String>) -> Response {
    let cors = (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    let Some(file) = plugins::resolve(&shared.plugins, &path) else {
        return (StatusCode::NOT_FOUND, [cors]).into_response();
    };
    match tokio::fs::read(&file).await {
        Ok(bytes) => {
            ([(header::CONTENT_TYPE, plugins::content_type(&file)), cors, (header::CACHE_CONTROL, "no-cache")], bytes)
                .into_response()
        }
        Err(_) => (StatusCode::NOT_FOUND, [cors]).into_response(),
    }
}

/// The WebSocket of the channel of the language server, or 404 without the channel.
async fn lsp_upgrade(State(shared): State<Arc<Shared>>, upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>) -> Response {
    let Some(channel) = shared.lsp.clone() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(upgrade) = upgrade else {
        return StatusCode::UPGRADE_REQUIRED.into_response();
    };
    upgrade.on_upgrade(move |socket| channel.serve(socket))
}

async fn upgrade(State(shared): State<Arc<Shared>>, upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>) -> Response {
    let Ok(upgrade) = upgrade else {
        return StatusCode::UPGRADE_REQUIRED.into_response();
    };
    upgrade.on_upgrade(move |socket| serve_client(shared, socket))
}

async fn serve_client(shared: Arc<Shared>, mut socket: WebSocket) {
    let udp = match connect_udp(shared.sclang) {
        Ok(udp) => udp,
        Err(error) => return close(&mut socket, 1011, &format!("cannot open a UDP socket: {error}")).await,
    };
    let (replaced, mut replacement) = oneshot::channel();
    let id = shared.register(replaced);
    shared.emit(Event::ClientConnected);
    // Subscribe before `recent`: a chunk between the two would otherwise wait for the next chunk.
    let mut changes = shared.stdio.as_ref().map(|stdio| stdio.output.subscribe());
    let mut cursor = 0;
    let mut datagram = vec![0; 65_536];
    if let Some(stdio) = &shared.stdio
        && !send_chunks(&mut socket, stdio.output.recent(REPLAY_SIZE), &mut cursor).await
    {
        return shared.unregister(id);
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
                if let Some(stdio) = &shared.stdio {
                    match to_stdin(&bytes) {
                        ToStdin::No => {}
                        ToStdin::Blob(blob) => {
                            stdio.stdin.write(blob.to_vec());
                            continue;
                        }
                        ToStdin::Invalid => {
                            shared.emit(Event::StdioInvalid);
                            continue;
                        }
                    }
                }
                // macOS reports the ICMP of a closed port to the next send or receive.
                if let Err(error) = udp.send(&bytes).await {
                    if error.kind() == io::ErrorKind::ConnectionRefused && socket.send(shared.unreachable()).await.is_err() {
                        break;
                    }
                }
            }
            received = udp.recv(&mut datagram) => {
                let message = match received {
                    Ok(size) => Message::Binary(Bytes::copy_from_slice(&datagram[..size])),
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
            _ = &mut replacement => {
                close(&mut socket, CLOSE_REPLACED, "another client connected").await;
                break;
            }
        }
    }
    shared.unregister(id);
}

/// Whether the output of sclang has new chunks: false once the output is gone. Without stdio, it never resolves.
async fn output_changed(changes: &mut Option<watch::Receiver<u64>>) -> bool {
    match changes {
        Some(changes) => changes.changed().await.is_ok(),
        None => std::future::pending().await,
    }
}

/// The size from which the lines of the notification `stdio` that the bridge gathered go to the client.
const LINES_SIZE: usize = 65_536;

/// The most bytes of output that a new client gets, the newest ones.
const REPLAY_SIZE: usize = 256 * 1024;

/// Sends each chunk to the client as a line of the notification `stdio`, the lines of many chunks in one message, and
/// moves `cursor` past the chunks. False when the client is gone.
async fn send_chunks(socket: &mut WebSocket, chunks: Vec<Chunk>, cursor: &mut u64) -> bool {
    let mut lines = Vec::new();
    for chunk in chunks {
        *cursor = chunk.seq + 1;
        let params = json!({ "stream": chunk.stream.name(), "seq": chunk.seq, "text": String::from_utf8_lossy(&chunk.bytes) });
        lines.extend_from_slice(format!("{}\n", json!({ "jsonrpc": "2.0", "method": "stdio", "params": params })).as_bytes());
        if lines.len() >= LINES_SIZE && socket.send(Message::Binary(Bytes::from(std::mem::take(&mut lines)))).await.is_err() {
            return false;
        }
    }
    lines.is_empty() || socket.send(Message::Binary(Bytes::from(lines))).await.is_ok()
}

/// The start of the OSC message `/stdio/send ,b`.
const STDIO_SEND: &[u8] = b"/stdio/send\0,b\0\0";

/// What a message of the client holds for the stdin of sclang.
enum ToStdin<'a> {
    /// The message is not `/stdio/send ,b`.
    No,
    Blob(&'a [u8]),
    /// The size of the blob does not fit the message.
    Invalid,
}

fn to_stdin(message: &[u8]) -> ToStdin<'_> {
    let Some(rest) = message.strip_prefix(STDIO_SEND) else {
        return ToStdin::No;
    };
    let Some((size, blob)) = rest.split_first_chunk::<4>() else {
        return ToStdin::Invalid;
    };
    let size = u32::from_be_bytes(*size) as usize;
    if blob.len() != size.next_multiple_of(4) {
        return ToStdin::Invalid;
    }
    ToStdin::Blob(&blob[..size])
}

/// Sends a close frame, and waits for the answer of the client or the end of the connection.
pub(crate) async fn close(socket: &mut WebSocket, code: u16, reason: &str) {
    let frame = CloseFrame { code, reason: Utf8Bytes::from(reason) };
    if socket.send(Message::Close(Some(frame))).await.is_err() {
        return;
    }
    let _ = timeout(CLOSE_TIMEOUT, async {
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

    async fn started(sclang: u16) -> Bench {
        started_with(sclang, std::env::temp_dir().join("sc-app-bridge-no-plugins")).await
    }

    async fn started_with(sclang: u16, plugins: PathBuf) -> Bench {
        started_full(sclang, plugins, None).await
    }

    async fn started_full(sclang: u16, plugins: PathBuf, stdio: Option<Stdio>) -> Bench {
        let (tx, events) = mpsc::unbounded_channel();
        let bridge = start(&format!("127.0.0.1:{sclang}"), 0, plugins, None, stdio, move |event| drop(tx.send(event))).await.unwrap();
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
        (started_full(sclang, std::env::temp_dir().join("sc-app-bridge-no-plugins"), Some(stdio)).await, output)
    }

    /// The OSC message `/stdio/send ,b` with `bytes`, as the page sends it.
    fn stdio_send(bytes: &[u8]) -> Vec<u8> {
        let mut message = STDIO_SEND.to_vec();
        message.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
        message.extend_from_slice(bytes);
        message.resize(message.len().next_multiple_of(4), 0);
        message
    }

    /// The params of the next `count` notifications `stdio`, which must come in whole lines, and the number of
    /// messages that held them.
    async fn stdio_params(client: &mut Client, count: usize) -> (Vec<serde_json::Value>, usize) {
        let (mut params, mut messages) = (Vec::new(), 0);
        while params.len() < count {
            let bytes = binary(client).await;
            messages += 1;
            assert!(bytes.ends_with(b"\n"), "a message that cuts a line");
            for line in bytes.split(|byte| *byte == b'\n').filter(|line| !line.is_empty()) {
                let line: serde_json::Value = serde_json::from_slice(line).unwrap();
                assert_eq!((&line["jsonrpc"], &line["method"]), (&json!("2.0"), &json!("stdio")), "{line}");
                params.push(line["params"].clone());
            }
        }
        assert_eq!(params.len(), count, "more notifications than asked");
        (params, messages)
    }

    /// The whole HTTP answer of the bridge on `port` to a GET of `path`, sent as it is.
    async fn get(port: u16, path: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        timeout(WAIT, stream.read_to_string(&mut response)).await.unwrap().unwrap();
        response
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
        assert_eq!(binary(&mut client).await, &b"from sclang\n"[..]);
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
        assert_eq!(binary(&mut client).await.len(), 65_000);
    }

    #[tokio::test]
    async fn a_port_where_nothing_listens_gives_unreachable() {
        let port = fake_sclang().local_addr().unwrap().port();
        let mut b = started(port).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(&b"to nobody"[..])).await.unwrap();
        let line: serde_json::Value = serde_json::from_slice(&binary(&mut client).await).unwrap();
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
    async fn a_host_of_sclang_without_an_ipv4_address_stops_the_start() {
        let plugins = std::env::temp_dir().join("sc-app-bridge-no-plugins");
        let error = start("[::1]:57120", 0, plugins, None, None, |_| {}).await.err().expect("an error");
        assert_eq!(error.to_string(), "[::1]:57120 has no IPv4 address");
    }

    #[tokio::test]
    async fn a_client_whose_udp_socket_does_not_open_here_on_port_0_gets_1011() {
        let b = started(0).await;
        let (mut client, _) = connect_async(format!("ws://127.0.0.1:{}/", b.bridge.port)).await.unwrap();
        assert_eq!(close_code(&mut client).await, 1011);
    }

    /// An app directory whose plugins folder holds `example/index.js`, next to a `config.json` that no
    /// answer may hold.
    fn app_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sc-app-bridge-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("plugins/example")).unwrap();
        std::fs::write(dir.join("plugins/example/index.js"), "export default 1;\n").unwrap();
        std::fs::write(dir.join("config.json"), "the configuration").unwrap();
        dir
    }

    #[tokio::test]
    async fn a_file_of_a_plugin_comes_with_its_type_for_any_origin() {
        let dir = app_dir("file");
        let b = started_with(57_998, dir.join("plugins")).await;
        let response = get(b.bridge.port, "/plugins/example/index.js").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        for header in ["content-type: text/javascript; charset=utf-8", "access-control-allow-origin: *", "cache-control: no-cache"] {
            assert!(response.to_lowercase().contains(header), "{header}: {response}");
        }
        assert!(response.ends_with("\r\n\r\nexport default 1;\n"), "{response}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_file_under_a_linked_plugin_folder_comes_too() {
        let dir = app_dir("link");
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::write(dir.join("lib/index.js"), "export default 2;\n").unwrap();
        std::os::unix::fs::symlink(dir.join("lib"), dir.join("plugins/linked")).unwrap();
        let b = started_with(57_995, dir.join("plugins")).await;
        let response = get(b.bridge.port, "/plugins/linked/index.js").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        assert!(response.ends_with("\r\n\r\nexport default 2;\n"), "{response}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn the_list_of_the_plugins_is_the_one_of_the_start() {
        let dir = app_dir("list");
        std::fs::write(dir.join("plugins/example/manifest.json"), "{}").unwrap();
        let b = started_with(57_994, dir.join("plugins")).await;
        std::fs::create_dir_all(dir.join("plugins/later")).unwrap();
        std::fs::write(dir.join("plugins/later/manifest.json"), "{}").unwrap();
        let response = get(b.bridge.port, "/plugins/").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        for header in ["content-type: application/json", "access-control-allow-origin: *", "cache-control: no-cache"] {
            assert!(response.to_lowercase().contains(header), "{header}: {response}");
        }
        let list: serde_json::Value = serde_json::from_str(response.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        let url = format!("http://127.0.0.1:{}/plugins/example/", b.bridge.port);
        assert_eq!(list, json!([{ "id": "example", "url": url }]));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_missing_file_gets_404_that_the_page_can_read() {
        let dir = app_dir("missing");
        let b = started_with(57_997, dir.join("plugins")).await;
        let response = get(b.bridge.port, "/plugins/example/missing.js").await;
        assert!(response.starts_with("HTTP/1.1 404"), "{response}");
        assert!(response.to_lowercase().contains("access-control-allow-origin: *"), "{response}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn no_path_reaches_a_file_outside_the_plugins_folder() {
        let dir = app_dir("outside");
        let b = started_with(57_996, dir.join("plugins")).await;
        for path in ["/plugins/../config.json", "/plugins/%2e%2e/config.json", "/plugins/example/%2e%2e/%2e%2e/config.json"] {
            let response = get(b.bridge.port, path).await;
            assert!(response.starts_with("HTTP/1.1 404"), "{path}: {response}");
            assert!(!response.contains("the configuration"), "{path}: {response}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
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
        assert_eq!(binary(&mut second).await, &b"y\n"[..]);
    }

    #[tokio::test]
    async fn a_client_gets_the_ring_then_each_new_chunk_as_the_notification_stdio() {
        let sclang = fake_sclang();
        let (mut b, output) = started_stdio(sclang.local_addr().unwrap().port(), &["compiling\n"], Written::default()).await;
        output.push(Stream::Err, Bytes::from_static(b"warning \xff\n"));
        let mut client = b.client().await;
        let ring = [json!({ "stream": "out", "seq": 0, "text": "compiling\n" }), json!({ "stream": "err", "seq": 1, "text": "warning \u{fffd}\n" })];
        assert_eq!(stdio_params(&mut client, 2).await.0, ring);
        output.push(Stream::Out, Bytes::from_static(b"-> 3\n"));
        assert_eq!(stdio_params(&mut client, 1).await.0, [json!({ "stream": "out", "seq": 2, "text": "-> 3\n" })]);
    }

    #[tokio::test]
    async fn a_ring_of_small_chunks_comes_in_few_messages() {
        let sclang = fake_sclang();
        let lines: Vec<String> = (0..10_000).map(|i| format!("{i}\n")).collect();
        let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
        let (mut b, _) = started_stdio(sclang.local_addr().unwrap().port(), &lines, Written::default()).await;
        let mut client = b.client().await;
        let (params, messages) = stdio_params(&mut client, 10_000).await;
        assert!(params.iter().enumerate().all(|(i, p)| p["seq"] == i && p["text"] == format!("{i}\n")));
        assert!(messages < 30, "{messages} messages");
    }

    #[tokio::test]
    async fn a_new_client_gets_the_ring_again() {
        let sclang = fake_sclang();
        let (mut b, _) = started_stdio(sclang.local_addr().unwrap().port(), &["banner\n"], Written::default()).await;
        let mut first = b.client().await;
        assert_eq!(stdio_params(&mut first, 1).await.0[0]["seq"], 0);
        let mut second = b.client().await;
        assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
        assert_eq!(stdio_params(&mut second, 1).await.0, [json!({ "stream": "out", "seq": 0, "text": "banner\n" })]);
    }

    #[tokio::test]
    async fn stdio_send_goes_to_the_stdin_of_sclang_and_not_to_udp() {
        let sclang = fake_sclang();
        let written = Written::default();
        let (mut b, _) = started_stdio(sclang.local_addr().unwrap().port(), &[], written.clone()).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(stdio_send("1 + 2\x0c é".as_bytes()))).await.unwrap();
        let mut short = stdio_send(b"abcd");
        short.truncate(short.len() - 4);
        client.send(WsMessage::binary(short)).await.unwrap();
        b.next(Event::StdioInvalid).await;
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
        client.send(WsMessage::binary(stdio_send(&[b'a'; 200_000]))).await.unwrap();
        client.send(WsMessage::binary(&b"to sclang"[..])).await.unwrap();
        assert_eq!(datagram(&sclang).await.0, b"to sclang");
    }

    #[tokio::test]
    async fn without_stdio_a_stdio_send_goes_to_udp_and_no_chunk_comes() {
        let sclang = fake_sclang();
        let mut b = started(sclang.local_addr().unwrap().port()).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(stdio_send(b"x"))).await.unwrap();
        let (request, from) = datagram(&sclang).await;
        assert_eq!(request, stdio_send(b"x"));
        sclang.send_to(b"from sclang\n", from).await.unwrap();
        assert_eq!(binary(&mut client).await, &b"from sclang\n"[..]);
    }
}
