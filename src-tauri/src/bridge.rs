//! The bridge between one WebSocket client and the UDP port of sclang. `src/bridge.ts` of the
//! sclang-rpc-bridge package is the same bridge in Node, and `docs/bridge.md` holds the contract that
//! both follow.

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
use tokio::sync::oneshot;
use tokio::time::timeout;

use crate::plugins;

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
}

impl fmt::Display for Event {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Event::ClientConnected => f.write_str("client connected"),
            Event::ClientClosed => f.write_str("client closed"),
            Event::Unreachable(sclang) => write!(f, "no sclang listens at {sclang}"),
        }
    }
}

/// A running bridge, which stops with the runtime that started it.
pub struct Bridge {
    pub ws_port: u16,
}

/// Starts a bridge between a client on the WebSocket at 127.0.0.1:`ws_port` and sclang at the UDP
/// address `sclang`, such as "127.0.0.1:57120". Port 0 picks a free port for the WebSocket. The same
/// server answers `GET /plugins/` with the list of the plugins of the folder `plugins`, which it
/// makes here, and `GET /plugins/<path>` with their files.
pub async fn start(
    sclang: &str,
    ws_port: u16,
    plugins: PathBuf,
    on_event: impl Fn(Event) + Send + Sync + 'static,
) -> io::Result<Bridge> {
    let sclang = tokio::net::lookup_host(sclang)
        .await?
        .find(SocketAddr::is_ipv4)
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                format!("{sclang} has no IPv4 address"),
            )
        })?;
    let ws = TcpListener::bind(("127.0.0.1", ws_port)).await?;
    let bridge = Bridge {
        ws_port: ws.local_addr()?.port(),
    };
    let catalog = plugins::list(
        &plugins,
        &format!("http://127.0.0.1:{}/plugins/", bridge.ws_port),
    )
    .to_string();
    let shared = Arc::new(Shared {
        sclang,
        plugins,
        catalog,
        on_event: Box::new(on_event),
        client: Mutex::default(),
    });
    let router = Router::new()
        .route("/plugins/", get(plugin_list))
        .route("/plugins/{*path}", get(plugin_file))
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
    on_event: Box<dyn Fn(Event) + Send + Sync>,
    client: Mutex<Client>,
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
        if client
            .current
            .as_ref()
            .is_some_and(|(current, _)| *current == id)
        {
            client.current = None;
            drop(client);
            self.emit(Event::ClientClosed);
        }
    }

    fn unreachable(&self) -> Message {
        self.emit(Event::Unreachable(self.sclang));
        let json = json!({ "jsonrpc": "2.0", "method": "unreachable", "params": { "message": format!("no sclang listens at {}", self.sclang) } });
        Message::Binary(Bytes::from(rpc_message(&json.to_string())))
    }
}

/// The OSC message `/rpc` with `json` as its string, as the quark sends a response or a notification.
fn rpc_message(json: &str) -> Vec<u8> {
    let mut bytes = Vec::new();
    for part in ["/rpc", ",s", json] {
        bytes.extend_from_slice(part.as_bytes());
        // An OSC string ends with a NUL, and more NULs up to a multiple of 4 bytes.
        bytes.resize((bytes.len() + 4) & !3, 0);
    }
    bytes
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
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, plugins::content_type(&file)),
                cors,
                (header::CACHE_CONTROL, "no-cache"),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => (StatusCode::NOT_FOUND, [cors]).into_response(),
    }
}

async fn upgrade(
    State(shared): State<Arc<Shared>>,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Response {
    let Ok(upgrade) = upgrade else {
        return StatusCode::UPGRADE_REQUIRED.into_response();
    };
    upgrade.on_upgrade(move |socket| serve_client(shared, socket))
}

async fn serve_client(shared: Arc<Shared>, mut socket: WebSocket) {
    let udp = match connect_udp(shared.sclang) {
        Ok(udp) => udp,
        Err(error) => {
            return close(
                &mut socket,
                1011,
                &format!("cannot open a UDP socket: {error}"),
            )
            .await;
        }
    };
    let (replaced, mut replacement) = oneshot::channel();
    let id = shared.register(replaced);
    shared.emit(Event::ClientConnected);
    let mut datagram = vec![0; 65_536];
    loop {
        tokio::select! {
            message = socket.recv() => {
                let bytes = match message {
                    Some(Ok(Message::Binary(bytes))) => bytes,
                    Some(Ok(Message::Text(text))) => Bytes::copy_from_slice(text.as_str().as_bytes()),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                };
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
            _ = &mut replacement => {
                close(&mut socket, CLOSE_REPLACED, "another client connected").await;
                break;
            }
        }
    }
    shared.unregister(id);
}

/// Sends a close frame, and waits for the answer of the client or the end of the connection.
async fn close(socket: &mut WebSocket, code: u16, reason: &str) {
    let frame = CloseFrame {
        code,
        reason: Utf8Bytes::from(reason),
    };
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
        socket
            .bind(&SocketAddr::from((Ipv4Addr::LOCALHOST, 0)).into())
            .unwrap();
        UdpSocket::from_std(socket.into()).unwrap()
    }

    async fn started(sclang: u16) -> Bench {
        started_with(
            sclang,
            std::env::temp_dir().join("sc-app-bridge-no-plugins"),
        )
        .await
    }

    async fn started_with(sclang: u16, plugins: PathBuf) -> Bench {
        let (tx, events) = mpsc::unbounded_channel();
        let bridge = start(&format!("127.0.0.1:{sclang}"), 0, plugins, move |event| {
            drop(tx.send(event))
        })
        .await
        .unwrap();
        Bench { bridge, events }
    }

    /// The whole HTTP answer of the bridge on `port` to a GET of `path`, sent as it is.
    async fn get(port: u16, path: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let request =
            format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        timeout(WAIT, stream.read_to_string(&mut response))
            .await
            .unwrap()
            .unwrap();
        response
    }

    impl Bench {
        async fn next(&mut self, wanted: Event) {
            loop {
                let event = timeout(WAIT, self.events.recv())
                    .await
                    .expect("an event")
                    .expect("the bridge runs");
                if event == wanted {
                    return;
                }
            }
        }

        /// A client that the bridge accepted.
        async fn client(&mut self) -> Client {
            let (client, _) = connect_async(format!("ws://127.0.0.1:{}/", self.bridge.ws_port))
                .await
                .unwrap();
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
        let (size, from) = timeout(WAIT, sclang.recv_from(&mut buffer))
            .await
            .expect("a datagram")
            .unwrap();
        buffer.truncate(size);
        (buffer, from)
    }

    #[tokio::test]
    async fn the_bridge_passes_datagrams_both_ways() {
        let sclang = fake_sclang();
        let mut b = started(sclang.local_addr().unwrap().port()).await;
        let mut client = b.client().await;
        client
            .send(WsMessage::binary(&b"to sclang"[..]))
            .await
            .unwrap();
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
        client
            .send(WsMessage::binary(vec![65; 65_000]))
            .await
            .unwrap();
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
        client
            .send(WsMessage::binary(&b"to nobody"[..]))
            .await
            .unwrap();
        let osc = binary(&mut client).await;
        assert!(osc.starts_with(b"/rpc\0\0\0\0,s\0\0"), "{osc:?}");
        assert_eq!(osc.len() % 4, 0);
        let string = &osc[12..osc[12..].iter().position(|&byte| byte == 0).unwrap() + 12];
        let json: serde_json::Value = serde_json::from_slice(string).unwrap();
        let message = format!("no sclang listens at 127.0.0.1:{port}");
        assert_eq!(
            json,
            json!({ "jsonrpc": "2.0", "method": "unreachable", "params": { "message": message } })
        );
        b.next(Event::Unreachable(SocketAddr::from((
            Ipv4Addr::LOCALHOST,
            port,
        ))))
        .await;
    }

    #[tokio::test]
    async fn plain_http_gets_426() {
        let b = started(57_999).await;
        let response = get(b.bridge.ws_port, "/").await;
        assert!(response.starts_with("HTTP/1.1 426"), "{response}");
    }

    #[tokio::test]
    async fn a_host_of_sclang_without_an_ipv4_address_stops_the_start() {
        let plugins = std::env::temp_dir().join("sc-app-bridge-no-plugins");
        let error = start("[::1]:57120", 0, plugins, |_| {})
            .await
            .err()
            .expect("an error");
        assert_eq!(error.to_string(), "[::1]:57120 has no IPv4 address");
    }

    #[tokio::test]
    async fn a_client_whose_udp_socket_does_not_open_here_on_port_0_gets_1011() {
        let b = started(0).await;
        let (mut client, _) = connect_async(format!("ws://127.0.0.1:{}/", b.bridge.ws_port))
            .await
            .unwrap();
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
        let response = get(b.bridge.ws_port, "/plugins/example/index.js").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        for header in [
            "content-type: text/javascript; charset=utf-8",
            "access-control-allow-origin: *",
            "cache-control: no-cache",
        ] {
            assert!(
                response.to_lowercase().contains(header),
                "{header}: {response}"
            );
        }
        assert!(
            response.ends_with("\r\n\r\nexport default 1;\n"),
            "{response}"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_file_under_a_linked_plugin_folder_comes_too() {
        let dir = app_dir("link");
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::write(dir.join("lib/index.js"), "export default 2;\n").unwrap();
        std::os::unix::fs::symlink(dir.join("lib"), dir.join("plugins/linked")).unwrap();
        let b = started_with(57_995, dir.join("plugins")).await;
        let response = get(b.bridge.ws_port, "/plugins/linked/index.js").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        assert!(
            response.ends_with("\r\n\r\nexport default 2;\n"),
            "{response}"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn the_list_of_the_plugins_is_the_one_of_the_start() {
        let dir = app_dir("list");
        std::fs::write(dir.join("plugins/example/manifest.json"), "{}").unwrap();
        let b = started_with(57_994, dir.join("plugins")).await;
        std::fs::create_dir_all(dir.join("plugins/later")).unwrap();
        std::fs::write(dir.join("plugins/later/manifest.json"), "{}").unwrap();
        let response = get(b.bridge.ws_port, "/plugins/").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        for header in [
            "content-type: application/json",
            "access-control-allow-origin: *",
            "cache-control: no-cache",
        ] {
            assert!(
                response.to_lowercase().contains(header),
                "{header}: {response}"
            );
        }
        let list: serde_json::Value =
            serde_json::from_str(response.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        let url = format!("http://127.0.0.1:{}/plugins/example/", b.bridge.ws_port);
        assert_eq!(list, json!([{ "id": "example", "url": url }]));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_missing_file_gets_404_that_the_page_can_read() {
        let dir = app_dir("missing");
        let b = started_with(57_997, dir.join("plugins")).await;
        let response = get(b.bridge.ws_port, "/plugins/example/missing.js").await;
        assert!(response.starts_with("HTTP/1.1 404"), "{response}");
        assert!(
            response
                .to_lowercase()
                .contains("access-control-allow-origin: *"),
            "{response}"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn no_path_reaches_a_file_outside_the_plugins_folder() {
        let dir = app_dir("outside");
        let b = started_with(57_996, dir.join("plugins")).await;
        for path in [
            "/plugins/../config.json",
            "/plugins/%2e%2e/config.json",
            "/plugins/example/%2e%2e/%2e%2e/config.json",
        ] {
            let response = get(b.bridge.ws_port, path).await;
            assert!(response.starts_with("HTTP/1.1 404"), "{path}: {response}");
            assert!(
                !response.contains("the configuration"),
                "{path}: {response}"
            );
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
}
