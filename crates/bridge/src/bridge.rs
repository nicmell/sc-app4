//! The bridge between one WebSocket client and the UDP port of sclang, which the app links, and which
//! `crates/bridge-node` gives Node. `docs/bridge.md` holds its contract. `osc.rs` holds the messages of the
//! WebSocket, `sclang.rs` the life of sclang, `lsp.rs` the channel of the language server, and `stdio.rs` the stdio of
//! sclang.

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
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, timeout, timeout_at};
use tower_http::services::ServeDir;

use crate::lsp::{self, ToClient};
use crate::osc::{self, FromClient};
use crate::sclang::{Launch, Sclang, State as SclangState};
use crate::stdio::{Chunk, Output};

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
    /// sclang started, with its pid.
    SclangStarted(u32),
    /// sclang stopped, or did not start, for this reason.
    SclangStopped(String),
    /// Bytes for the stdin of sclang came while no sclang runs.
    StdinDropped,
    /// A write to the stdin of sclang failed, with this error.
    StdinFailed(String),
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
            Event::SclangStarted(pid) => write!(f, "sclang started, pid {pid}"),
            Event::SclangStopped(reason) => write!(f, "sclang stopped: {reason}"),
            Event::StdinDropped => f.write_str("sclang is not running: nothing reads its stdin"),
            Event::StdinFailed(error) => write!(f, "cannot write to the stdin of sclang: {error}"),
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
    /// The task of the life of sclang.
    sclang: JoinHandle<()>,
}

impl Bridge {
    /// Stops the bridge: closes its client with 1001, closes the connection of sclang to the language server, closes
    /// the listeners, and stops sclang. Returns once sclang exited, and the other tasks ended or `STOP_TIMEOUT` passed.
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
        let _ = self.sclang.await;
    }

    /// Writes `bytes` to the stdin of the sclang that runs. While none runs, they go nowhere, and the ring says so.
    pub fn write_stdin(&self, bytes: Vec<u8>) {
        self.shared.sclang.write_stdin(bytes);
    }
}

#[cfg(test)]
impl Bridge {
    /// The ring of the output of sclang.
    fn output(&self) -> Arc<Output> {
        self.shared.output.clone()
    }
}

/// Resolves once the bridge of `stopping` stops.
pub(crate) async fn stopped(stopping: &mut watch::Receiver<bool>) {
    // The sender lives in `Shared`, which a `Bridge` holds until `stop`: without the sender, no stop can come.
    if stopping.wait_for(|stopping| *stopping).await.is_err() {
        std::future::pending::<()>().await;
    }
}

/// What a bridge serves.
pub struct Options {
    /// The listener of the WebSocket, which the host binds on 127.0.0.1.
    pub listener: std::net::TcpListener,
    /// The UDP address of sclang, such as "127.0.0.1:57120". Its port is the `-u` of the sclang that the bridge starts.
    pub sclang: String,
    /// The path of sclang.
    pub sclang_path: String,
    /// Whether the output of sclang also goes to the stdout and the stderr of the host.
    pub echo: bool,
    /// The routes of the host, without a fallback, which the server of the bridge answers too.
    pub routes: Router,
    /// The listener where sclang dials the language server, for the channel of the language server.
    pub lsp: Option<std::net::TcpListener>,
    /// A folder that the server answers to `GET` and `HEAD` without an upgrade, such as the built page of a plugin.
    pub files: Option<PathBuf>,
}

/// Starts a bridge between a client on the WebSocket of `options.listener` and sclang at the UDP address
/// `options.sclang`, which a client starts. The bridge sends the output of sclang to the client, and writes each
/// `/stdio` of the client to the stdin of sclang. The same server answers the routes of the host, and the files of
/// `files`. With `lsp`, it carries the channel of the language server in the messages `/lsp`.
pub async fn start(options: Options, on_event: impl Fn(Event) + Send + Sync + 'static) -> io::Result<Bridge> {
    let Options { listener, sclang, sclang_path, echo, routes, lsp, files } = options;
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
    let output = Output::new();
    let connected = watch::Sender::new(false);
    let launch = Launch { path: sclang_path, port: sclang.port(), echo };
    let (life, sclang_task) =
        Sclang::spawn(launch, output.clone(), on_event.clone(), connected.subscribe(), stopping.subscribe(), lsp.clone());
    let files = files.map(ServeDir::new);
    let shared = Arc::new(Shared {
        sclang_address: sclang,
        on_event,
        client: Mutex::default(),
        connected,
        lsp,
        output,
        sclang: life,
        files,
        stopping,
    });
    let router = Router::new().fallback(upgrade).with_state(shared.clone()).merge(routes);
    // The graceful shutdown waits for the HTTP connections, but a WebSocket runs in a task of its own after its
    // upgrade: each such task stops itself.
    let serve = axum::serve(ws, router).with_graceful_shutdown(async move { stopped(&mut shutdown).await });
    tasks.push(tokio::spawn(async move {
        let _ = serve.await;
    }));
    Ok(Bridge { port, shared, tasks, sclang: sclang_task })
}

struct Shared {
    /// The UDP address of sclang.
    sclang_address: SocketAddr,
    on_event: Arc<dyn Fn(Event) + Send + Sync>,
    client: Mutex<Client>,
    /// True while a client is connected.
    connected: watch::Sender<bool>,
    lsp: Option<Arc<lsp::Channel>>,
    /// The ring of the output of sclang.
    output: Arc<Output>,
    sclang: Arc<Sclang>,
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
        self.connected.send_replace(true);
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
            self.connected.send_replace(false);
            drop(client);
            self.emit(Event::ClientClosed);
        }
    }

    fn unreachable(&self) -> Message {
        self.emit(Event::Unreachable(self.sclang_address));
        let message = format!("no sclang listens at {}", self.sclang_address);
        let line = json!({ "jsonrpc": "2.0", "method": "unreachable", "params": { "message": message } });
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
    let udp = match connect_udp(shared.sclang_address) {
        Ok(udp) => udp,
        Err(error) => return close(&mut socket, 1011, &format!("cannot open a UDP socket: {error}")).await,
    };
    let mut stopping = shared.stopping.subscribe();
    // The task of an upgrade can begin after the stop of the bridge: it must start no sclang.
    if *stopping.borrow() {
        return close(&mut socket, CLOSE_STOPPED, "the bridge stopped").await;
    }
    let (replaced, mut replacement) = oneshot::channel();
    let id = shared.register(replaced);
    shared.emit(Event::ClientConnected);
    let (lsp_id, mut lsp_events) = shared.lsp.as_ref().map(|channel| channel.attach()).unzip();
    // Subscribe before `recent` and `start`: a chunk would otherwise wait for the next one, and the pid of the start
    // would go lost.
    let mut chunks = shared.output.subscribe();
    let mut life = Some(shared.sclang.changes());
    let mut cursor = 0;
    let mut datagram = vec![0; 65_536];
    if !send_chunks(&mut socket, shared.output.id, shared.output.recent(REPLAY_SIZE), &mut cursor).await {
        return shared.leave(id, lsp_id);
    }
    shared.sclang.start();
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
                    FromClient::Stdio(blob) => shared.sclang.write_stdin(blob.to_vec()),
                    FromClient::Lsp => {
                        if let (Some(channel), Some(lsp_id)) = (&shared.lsp, lsp_id) {
                            channel.to_sclang(lsp_id, &bytes);
                        }
                    }
                    FromClient::Start => shared.sclang.start(),
                    FromClient::Stop => shared.sclang.stop(),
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
            Ok(()) = chunks.changed() => {
                if !send_chunks(&mut socket, shared.output.id, shared.output.since(cursor), &mut cursor).await {
                    break;
                }
            }
            change = sclang_change(&mut life, &shared.sclang) => {
                let message = match change {
                    Some(SclangState::Running(pid)) => osc::with_int("/start", pid as i32),
                    Some(SclangState::Stopped(Some(reason))) => osc::with_string("/stop", &reason),
                    Some(SclangState::Stopped(None) | SclangState::Stopping(_)) => continue,
                    None => {
                        life = None;
                        continue;
                    }
                };
                if socket.send(Message::Binary(message)).await.is_err() {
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

/// The next change of the state of sclang. After a lag, the state of now. Without the life of sclang, never.
async fn sclang_change(changes: &mut Option<broadcast::Receiver<SclangState>>, sclang: &Sclang) -> Option<SclangState> {
    let Some(receiver) = changes else { return std::future::pending().await };
    match receiver.recv().await {
        Ok(state) => Some(state),
        Err(RecvError::Lagged(_)) => Some(sclang.state()),
        Err(RecvError::Closed) => None,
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

/// Sends each chunk of the ring `ring` to the client as a line of the message `/stdio`, the lines of many chunks in one
/// message, and moves `cursor` past the chunks. False when the client is gone.
async fn send_chunks(socket: &mut WebSocket, ring: u32, chunks: Vec<Chunk>, cursor: &mut u64) -> bool {
    let mut lines = Vec::new();
    for chunk in chunks {
        *cursor = chunk.seq + 1;
        let text = String::from_utf8_lossy(&chunk.bytes);
        let line = json!({ "ring": ring, "stream": chunk.stream.name(), "seq": chunk.seq, "text": text });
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
    use std::path::{Path, PathBuf};

    use futures_util::{SinkExt, StreamExt};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::mpsc::{self, UnboundedReceiver};
    use tokio_tungstenite::tungstenite::Message as WsMessage;
    use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

    use super::*;
    use crate::osc::{Argument, decode};
    use crate::sclang::tests::{fake_sclang, free_port, sclang_port, spawning};
    use crate::stdio::Stream;

    const WAIT: Duration = Duration::from_secs(5);

    type Client = WebSocketStream<MaybeTlsStream<TcpStream>>;

    struct Bench {
        bridge: Bridge,
        events: UnboundedReceiver<Event>,
    }

    /// A fake sclang in UDP: a socket on 127.0.0.1 that can send datagrams of 64 KB.
    fn udp_sclang() -> UdpSocket {
        udp_sclang_on(0)
    }

    /// A fake sclang in UDP on `port`, as a sclang that runs binds it.
    fn udp_sclang_on(port: u16) -> UdpSocket {
        let _spawning = spawning();
        let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).unwrap();
        socket.set_send_buffer_size(SEND_BUFFER).unwrap();
        socket.set_nonblocking(true).unwrap();
        socket.bind(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)).into()).unwrap();
        UdpSocket::from_std(socket.into()).unwrap()
    }

    /// The options of a bridge on a free port of 127.0.0.1, for sclang at the UDP port `sclang`. The path of sclang
    /// leads nowhere, so a client that opens gets the error of the start.
    fn options(sclang: u16, routes: Router) -> Options {
        let listener = listener();
        Options {
            listener,
            sclang: format!("127.0.0.1:{sclang}"),
            sclang_path: "/nowhere/sclang".into(),
            echo: false,
            routes,
            lsp: None,
            files: None,
        }
    }

    /// A listener on a free port of 127.0.0.1.
    fn listener() -> std::net::TcpListener {
        let _spawning = spawning();
        std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap()
    }

    async fn started(sclang: u16) -> Bench {
        started_with(options(sclang, Router::new())).await
    }

    async fn started_with(options: Options) -> Bench {
        let (tx, events) = mpsc::unbounded_channel();
        let bridge = start(options, move |event| drop(tx.send(event))).await.unwrap();
        Bench { bridge, events }
    }

    /// A bridge whose client started the fake sclang of `body` on a free UDP port: the bench, the client, the pid of
    /// sclang, its port and the folder of the fake.
    async fn running(name: &str, body: &str) -> (Bench, Page, u32, u16, PathBuf) {
        let (b, page, pid, port, dir, _) = launch(name, body, false).await;
        (b, page, pid, port, dir)
    }

    /// `running`, and with `lsp` the channel of the language server on a free port, which comes last. Another process,
    /// such as another run of these tests, can hold the UDP port: the start then fails, and another port gets a new bridge.
    async fn launch(name: &str, body: &str, lsp: bool) -> (Bench, Page, u32, u16, PathBuf, Option<u16>) {
        let (dir, path) = fake_sclang(name, body);
        for _ in 0..20 {
            let port = sclang_port();
            let listener = lsp.then(|| std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap());
            let lsp_port = listener.as_ref().map(|listener| listener.local_addr().unwrap().port());
            let options = Options { sclang_path: path.clone(), lsp: listener, ..options(port, Router::new()) };
            let mut b = started_with(options).await;
            let mut page = b.page().await;
            match page.started_or_stopped().await {
                Ok(pid) => return (b, page, pid, port, dir, lsp_port),
                Err(reason) if reason.contains("is busy") => continue,
                Err(reason) => panic!("sclang did not start: {reason}"),
            }
        }
        panic!("every UDP port that free_port gave was busy");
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
    fn page(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sc-app-bridge-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("page/static")).unwrap();
        std::fs::write(dir.join("page/index.html"), "<p>the page</p>").unwrap();
        std::fs::write(dir.join("page/static/app.js"), "export {};\n").unwrap();
        std::fs::write(dir.join("secret.txt"), "the secret").unwrap();
        dir
    }

    /// Waits until `done` holds, for at most `WAIT`, and tells whether it did.
    async fn wait_for(mut done: impl FnMut() -> bool) -> bool {
        timeout(WAIT, async {
            while !done() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .is_ok()
    }

    impl Bench {
        async fn next(&mut self, wanted: Event) {
            self.next_where(|event| *event == wanted).await;
        }

        async fn next_where(&mut self, wanted: impl Fn(&Event) -> bool) -> Event {
            loop {
                let event = timeout(WAIT, self.events.recv()).await.expect("an event").expect("the bridge runs");
                if wanted(&event) {
                    return event;
                }
            }
        }

        /// A client that the bridge accepted.
        async fn client(&mut self) -> Client {
            let (client, _) = connect_async(format!("ws://127.0.0.1:{}/", self.bridge.port)).await.unwrap();
            self.next(Event::ClientConnected).await;
            client
        }

        async fn page(&mut self) -> Page {
            Page { client: self.client().await, chunks: Vec::new() }
        }
    }

    async fn binary(client: &mut Client) -> Bytes {
        match timeout(WAIT, client.next()).await.expect("a message") {
            Some(Ok(WsMessage::Binary(bytes))) => bytes,
            other => panic!("not a binary message: {other:?}"),
        }
    }

    /// The argument of the next message at `address`, past the messages at other addresses.
    async fn next(client: &mut Client, address: &str) -> Argument {
        loop {
            let (got, argument) = decode(&binary(client).await);
            if got == address {
                return argument;
            }
        }
    }

    /// The blob of the next message at `address`, which must be `address ,b`.
    async fn blob(client: &mut Client, address: &str) -> Vec<u8> {
        match next(client, address).await {
            Argument::Blob(blob) => blob,
            other => panic!("not {address} ,b: {other:?}"),
        }
    }

    /// The code of the close frame, past the binary messages.
    async fn close_code(client: &mut Client) -> u16 {
        loop {
            match timeout(WAIT, client.next()).await.expect("a close frame") {
                Some(Ok(WsMessage::Binary(_))) => continue,
                Some(Ok(WsMessage::Close(Some(frame)))) => return frame.code.into(),
                other => panic!("not a close frame: {other:?}"),
            }
        }
    }

    /// The chunks of the next `count` lines of `/stdio`, which must come in whole lines, and the number of messages
    /// that held them.
    async fn stdio_chunks(client: &mut Client, count: usize) -> (Vec<serde_json::Value>, usize) {
        let (mut chunks, mut messages) = (Vec::new(), 0);
        while chunks.len() < count {
            let lines = blob(client, "/stdio").await;
            messages += 1;
            chunks.extend(lines_of(&lines));
        }
        assert_eq!(chunks.len(), count, "more chunks than asked");
        (chunks, messages)
    }

    /// The chunks of the lines of a `/stdio`, which must end with a whole line, without their ring, which must be a
    /// number.
    fn lines_of(lines: &[u8]) -> Vec<serde_json::Value> {
        assert!(lines.ends_with(b"\n"), "a message that cuts a line");
        let chunk = |line: &[u8]| {
            let mut chunk: serde_json::Value = serde_json::from_slice(line).unwrap();
            let ring = chunk.as_object_mut().unwrap().remove("ring");
            assert!(ring.as_ref().is_some_and(serde_json::Value::is_u64), "a chunk without its ring: {ring:?}");
            chunk
        };
        lines.split(|byte| *byte == b'\n').filter(|line| !line.is_empty()).map(chunk).collect()
    }

    /// A client, with the chunks of `/stdio` that it got so far.
    struct Page {
        client: Client,
        chunks: Vec<serde_json::Value>,
    }

    impl Page {
        async fn send(&mut self, message: Bytes) {
            self.client.send(WsMessage::binary(message)).await.unwrap();
        }

        /// The argument of the next message at `address`. The chunks of `/stdio` on the way go to `chunks`.
        async fn next(&mut self, address: &str) -> Argument {
            loop {
                let message = match timeout(WAIT, self.client.next()).await {
                    Ok(Some(Ok(WsMessage::Binary(bytes)))) => bytes,
                    other => panic!("no {address}, after {:?}: {other:?}", self.texts()),
                };
                let (got, argument) = decode(&message);
                if let ("/stdio", Argument::Blob(lines)) = (got.as_str(), &argument) {
                    self.chunks.extend(lines_of(lines));
                }
                if got == address {
                    return argument;
                }
            }
        }

        /// The pid of the next `/start`, or the reason of the next `/stop`.
        async fn started_or_stopped(&mut self) -> Result<u32, String> {
            loop {
                let (got, argument) = decode(&binary(&mut self.client).await);
                match (got.as_str(), argument) {
                    ("/start", Argument::Int(pid)) => return Ok(pid as u32),
                    ("/stop", Argument::String(reason)) => return Err(reason),
                    ("/stdio", Argument::Blob(lines)) => self.chunks.extend(lines_of(&lines)),
                    _ => {}
                }
            }
        }

        /// The texts of the chunks so far.
        fn texts(&self) -> Vec<&str> {
            self.chunks.iter().map(|chunk| chunk["text"].as_str().unwrap()).collect()
        }

        /// Waits until a chunk holds `text`.
        async fn wait_for_text(&mut self, text: &str) {
            while !self.texts().contains(&text) {
                self.next("/stdio").await;
            }
        }
    }

    async fn datagram(sclang: &UdpSocket) -> (Vec<u8>, SocketAddr) {
        let mut buffer = vec![0; 65_536];
        let (size, from) = timeout(WAIT, sclang.recv_from(&mut buffer)).await.expect("a datagram").unwrap();
        buffer.truncate(size);
        (buffer, from)
    }

    fn file(dir: &Path, name: &str) -> Vec<u8> {
        std::fs::read(dir.join(name)).unwrap_or_default()
    }

    /// The JSON in the next packet that a fake sclang reads on the channel of the language server.
    async fn lsp_packet(sclang: &mut TcpStream) -> Vec<u8> {
        let mut size = [0; 4];
        timeout(WAIT, sclang.read_exact(&mut size)).await.expect("a packet").unwrap();
        let mut packet = vec![0; u32::from_be_bytes(size) as usize];
        timeout(WAIT, sclang.read_exact(&mut packet)).await.expect("the rest of a packet").unwrap();
        match decode(&packet) {
            (address, Argument::Blob(json)) if address == "/lsp" => json,
            other => panic!("not /lsp ,b: {other:?}"),
        }
    }

    #[tokio::test]
    async fn the_bridge_passes_datagrams_both_ways() {
        let sclang = udp_sclang();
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
        let sclang = udp_sclang();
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
        let port = sclang_port();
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
        let sclang = udp_sclang();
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
        let sclang = udp_sclang();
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
        bind_soon(port).expect("the port of the WebSocket is free");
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

    /// A listener on 127.0.0.1 at `port`, within 1 s.
    fn bind_soon(port: u16) -> io::Result<std::net::TcpListener> {
        // A spawn copies every descriptor of the process until its exec, and the parallel tests spawn fakes: a listener
        // closed meanwhile held its port for 10 to 20 ms in that copy.
        let deadline = std::time::Instant::now() + Duration::from_secs(1);
        loop {
            match std::net::TcpListener::bind(("127.0.0.1", port)) {
                Err(error) if error.kind() == io::ErrorKind::AddrInUse && std::time::Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                bound => return bound,
            }
        }
    }

    #[tokio::test]
    async fn after_stop_both_ports_bind_again_while_a_client_closes() {
        let sclang = udp_sclang();
        let lsp = listener();
        let lsp_port = lsp.local_addr().unwrap().port();
        let mut b = started_with(Options { lsp: Some(lsp), ..options(sclang.local_addr().unwrap().port(), Router::new()) }).await;
        let _client = b.client().await;
        let port = b.bridge.port;
        b.bridge.stop().await;
        bind_soon(port).expect("the port of the WebSocket is free");
        bind_soon(lsp_port).expect("the port of the language server is free");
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
        let sclang = udp_sclang();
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
        let mut b = started(57_999).await;
        let output = b.bridge.output();
        output.push(Stream::Out, Bytes::from_static(b"compiling\n"));
        output.push(Stream::Err, Bytes::from_static(b"warning \xff\n"));
        let mut client = b.client().await;
        let ring = [json!({ "stream": "out", "seq": 0, "text": "compiling\n" }), json!({ "stream": "err", "seq": 1, "text": "warning \u{fffd}\n" })];
        assert_eq!(stdio_chunks(&mut client, 2).await.0, ring);
        // The client started a sclang whose path leads nowhere.
        let stopped = stdio_chunks(&mut client, 1).await.0;
        assert!(stopped[0]["seq"] == 2 && stopped[0]["text"].as_str().unwrap().starts_with("sclang stopped: "), "{stopped:?}");
        output.push(Stream::Out, Bytes::from_static(b"-> 3\n"));
        assert_eq!(stdio_chunks(&mut client, 1).await.0, [json!({ "stream": "out", "seq": 3, "text": "-> 3\n" })]);
    }

    #[tokio::test]
    async fn a_ring_of_small_chunks_comes_in_few_messages() {
        let mut b = started(57_999).await;
        for i in 0..10_000 {
            b.bridge.output().push(Stream::Out, Bytes::from(format!("{i}\n")));
        }
        let mut client = b.client().await;
        let (chunks, messages) = stdio_chunks(&mut client, 10_000).await;
        assert!(chunks.iter().enumerate().all(|(i, chunk)| chunk["seq"] == i && chunk["text"] == format!("{i}\n")));
        assert!(messages < 30, "{messages} messages");
    }

    #[tokio::test]
    async fn a_new_client_gets_the_ring_again() {
        let mut b = started(57_999).await;
        b.bridge.output().push(Stream::Out, Bytes::from_static(b"banner\n"));
        let mut first = b.client().await;
        assert_eq!(stdio_chunks(&mut first, 1).await.0, [json!({ "stream": "out", "seq": 0, "text": "banner\n" })]);
        b.next_where(|event| matches!(event, Event::SclangStopped(_))).await;
        let mut second = b.client().await;
        assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
        let chunks = stdio_chunks(&mut second, 2).await.0;
        assert_eq!(chunks[0], json!({ "stream": "out", "seq": 0, "text": "banner\n" }));
        assert!(chunks[1]["text"].as_str().unwrap().starts_with("sclang stopped: "), "{chunks:?}");
    }

    #[tokio::test]
    async fn without_the_channel_lsp_goes_nowhere() {
        let sclang = udp_sclang();
        let mut b = started(sclang.local_addr().unwrap().port()).await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(osc::with_blob("/lsp", b"{}"))).await.unwrap();
        client.send(WsMessage::binary(&b"to sclang"[..])).await.unwrap();
        assert_eq!(datagram(&sclang).await.0, b"to sclang");
    }

    #[tokio::test]
    async fn a_client_that_opens_starts_sclang_and_gets_its_pid_then_its_output() {
        let (mut b, mut page, pid, _, dir) = running("opens", "echo banner; exec cat > /dev/null").await;
        page.wait_for_text("banner\n").await;
        assert_eq!(page.texts(), [format!("sclang started, pid {pid}\n").as_str(), "banner\n"]);
        b.next(Event::SclangStarted(pid)).await;
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_client_that_replaces_another_keeps_the_pid_and_the_other_gets_4002() {
        let (mut b, mut first, pid, _, dir) = running("replaces", "exec cat > /dev/null").await;
        let mut second = b.page().await;
        assert_eq!(second.next("/start").await, Argument::Int(pid as i32));
        assert_eq!(close_code(&mut first.client).await, CLOSE_REPLACED);
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn sclang_stops_after_the_grace_and_a_client_within_the_grace_keeps_it() {
        let (mut b, first, pid, _, dir) = running("grace", r#"cat > /dev/null; touch "$(dirname "$0")/quit""#).await;
        drop(first);
        b.next(Event::ClientClosed).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        let mut second = b.page().await;
        assert_eq!(second.next("/start").await, Argument::Int(pid as i32));
        drop(second);
        b.next(Event::ClientClosed).await;
        b.next(Event::SclangStopped("exited with code 0".into())).await;
        assert!(dir.join("quit").exists(), "sclang did not see the end of its stdin");
        let mut third = b.page().await;
        let Argument::Int(next) = third.next("/start").await else { panic!("no pid") };
        assert_ne!(next as u32, pid);
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn stop_sends_the_reason_and_a_start_during_the_stop_waits_for_its_end() {
        let (b, mut page, pid, _, dir) = running("restart", "cat > /dev/null; sleep 0.2").await;
        page.send(osc::without_arguments("/stop")).await;
        page.send(osc::without_arguments("/start")).await;
        assert_eq!(page.next("/stop").await, Argument::String("exited with code 0".into()));
        let Argument::Int(next) = page.next("/start").await else { panic!("no pid") };
        assert_ne!(next as u32, pid);
        page.wait_for_text(&format!("sclang started, pid {next}\n")).await;
        let texts = page.texts();
        let stopped = texts.iter().position(|text| *text == "sclang stopped: exited with code 0\n").expect("the line of the stop");
        let started = texts.iter().position(|text| *text == format!("sclang started, pid {next}\n")).unwrap();
        assert!(stopped < started, "{texts:?}");
        page.send(osc::without_arguments("/start")).await;
        assert_eq!(page.next("/start").await, Argument::Int(next));
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_sclang_that_exits_by_itself_sends_its_code_and_nothing_starts_it_again() {
        let (b, mut page, _, _, dir) = running("exits", "sleep 0.2; exit 3").await;
        assert_eq!(page.next("/stop").await, Argument::String("exited with code 3".into()));
        let more = timeout(Duration::from_millis(500), page.next("/start")).await;
        assert!(more.is_err(), "sclang started again: {more:?}");
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_busy_port_or_a_missing_sclang_sends_stop_with_the_error_and_runs_nothing() {
        let (dir, path) = fake_sclang("busy-bridge", r#"touch "$(dirname "$0")/ran""#);
        let taken = udp_sclang();
        let port = taken.local_addr().unwrap().port();
        let mut b = started_with(Options { sclang_path: path, ..options(port, Router::new()) }).await;
        let mut page = b.page().await;
        let busy = format!("UDP port {port} is busy: another sclang may be listening there");
        assert_eq!(page.started_or_stopped().await, Err(busy));
        let mut b = started(free_port()).await;
        let mut page = b.page().await;
        let missing = page.started_or_stopped().await.unwrap_err();
        assert!(missing.starts_with("cannot run /nowhere/sclang: ") || missing.contains("is busy"), "{missing}");
        assert!(!dir.join("ran").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn rpc_reaches_sclang_as_it_is_and_a_datagram_of_65000_bytes_comes_back_in_rpc() {
        let (b, mut page, _, port, dir) = running("udp", "exec cat > /dev/null").await;
        let sclang = udp_sclang_on(port);
        let request = osc::with_blob("/rpc", b"{\"id\":\"1\"}");
        page.send(request.clone()).await;
        let (got, from) = datagram(&sclang).await;
        assert_eq!(got, request);
        sclang.send_to(&[66; 65_000], from).await.unwrap();
        assert_eq!(page.next("/rpc").await, Argument::Blob(vec![66; 65_000]));
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn stdio_and_write_stdin_reach_stdin_and_without_sclang_they_bring_the_error() {
        let (mut b, mut page, _, _, dir) = running("stdin", r#"exec cat > "$(dirname "$0")/stdin""#).await;
        page.send(osc::with_blob("/stdio", "1 + 2\x0c é".as_bytes())).await;
        let mut short = osc::with_blob("/stdio", b"abcd").to_vec();
        short.truncate(short.len() - 4);
        page.send(Bytes::from(short)).await;
        b.next(Event::BlobInvalid("/stdio")).await;
        b.bridge.write_stdin(b"x".to_vec());
        let wanted = "1 + 2\x0c éx".as_bytes();
        assert!(wait_for(|| file(&dir, "stdin") == wanted).await, "{:?}", file(&dir, "stdin"));
        page.send(osc::without_arguments("/stop")).await;
        page.next("/stop").await;
        page.send(osc::with_blob("/stdio", b"lost")).await;
        page.wait_for_text("ERROR: sclang is not running: nothing reads its stdin\n").await;
        let error = page.chunks.last().unwrap();
        assert_eq!(error["stream"], "err");
        b.next(Event::StdinDropped).await;
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_stdin_that_sclang_does_not_read_delays_no_request() {
        let (b, mut page, _, port, dir) = running("unread", "exec sleep 60").await;
        let sclang = udp_sclang_on(port);
        // Nothing reads the stdin of the fake, so the writer blocks once the pipe is full.
        page.send(osc::with_blob("/stdio", &[b'a'; 200_000])).await;
        page.send(Bytes::from_static(b"to sclang")).await;
        assert_eq!(datagram(&sclang).await.0, b"to sclang");
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn the_stop_of_the_bridge_stops_sclang_closes_the_client_with_1001_and_frees_its_port() {
        let (b, mut page, _, _, dir) = running("bridge-stop", r#"cat > /dev/null; touch "$(dirname "$0")/quit""#).await;
        let bridge_port = b.bridge.port;
        b.bridge.stop().await;
        assert!(dir.join("quit").exists(), "the stop returned before sclang exited");
        assert_eq!(close_code(&mut page.client).await, CLOSE_STOPPED);
        bind_soon(bridge_port).expect("the port of the WebSocket is free");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_stop_of_sclang_drops_the_messages_that_wait_for_the_language_server() {
        let (b, mut page, _, _, dir, lsp_port) = launch("lsp-queue", "exec cat > /dev/null", true).await;
        page.send(osc::with_blob("/lsp", br#"{"id":1}"#)).await;
        page.send(osc::without_arguments("/stop")).await;
        page.next("/stop").await;
        page.send(osc::without_arguments("/start")).await;
        page.next("/start").await;
        let mut sclang = TcpStream::connect(("127.0.0.1", lsp_port.unwrap())).await.unwrap();
        page.send(osc::with_blob("/lsp", br#"{"id":2}"#)).await;
        assert_eq!(lsp_packet(&mut sclang).await, br#"{"id":2}"#);
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn after_a_restart_of_sclang_seq_keeps_rising_and_the_ring_holds_its_lines() {
        let (b, mut page, pid, _, dir) = running("seq", "echo hello; exec cat > /dev/null").await;
        page.wait_for_text("hello\n").await;
        page.send(osc::without_arguments("/stop")).await;
        page.next("/stop").await;
        page.send(osc::without_arguments("/start")).await;
        let Argument::Int(next) = page.next("/start").await else { panic!("no pid") };
        while page.texts().iter().filter(|text| **text == "hello\n").count() < 2 {
            page.next("/stdio").await;
        }
        let started = |pid| format!("sclang started, pid {pid}\n");
        let lines = [started(pid), "hello\n".into(), "sclang stopped: exited with code 0\n".into(), started(next as u32), "hello\n".into()];
        assert_eq!(page.texts(), lines.iter().map(String::as_str).collect::<Vec<_>>());
        let seqs: Vec<u64> = page.chunks.iter().map(|chunk| chunk["seq"].as_u64().unwrap()).collect();
        assert!(seqs.windows(2).all(|pair| pair[0] < pair[1]), "{seqs:?}");
        b.bridge.stop().await;
        std::fs::remove_dir_all(dir).unwrap();
    }
}
