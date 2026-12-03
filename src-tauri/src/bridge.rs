//! The bridge between one WebSocket client and the UDP port of sclang. `bridge/bridge.ts` of the
//! sclang-rpc package is the same bridge in Node, and the README of that package holds the
//! contract that both follow.

use std::collections::HashMap;
use std::fmt;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::ws::rejection::WebSocketUpgradeRejection;
use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::json;
use socket2::{Domain, Protocol, Socket, Type};
use tokio::net::{TcpListener, UdpSocket};
use tokio::sync::oneshot;
use tokio::time::timeout;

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
    ClientRejected(String),
    Unreachable(SocketAddr),
}

impl fmt::Display for Event {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Event::ClientConnected => f.write_str("client connected"),
            Event::ClientClosed => f.write_str("client closed"),
            Event::ClientRejected(reason) => write!(f, "client rejected: {reason}"),
            Event::Unreachable(sclang) => write!(f, "no sclang listens at {sclang}"),
        }
    }
}

/// A running bridge, which stops with the runtime that started it.
pub struct Bridge {
    pub ws_port: u16,
}

/// Starts a bridge between a client on the WebSocket at 127.0.0.1:`ws_port` and sclang at the UDP
/// address `sclang`, such as "127.0.0.1:57120". Port 0 picks a free port for the WebSocket.
pub async fn start(
    sclang: &str,
    ws_port: u16,
    token: String,
    on_event: impl Fn(Event) + Send + Sync + 'static,
) -> io::Result<Bridge> {
    let sclang = tokio::net::lookup_host(sclang)
        .await?
        .find(SocketAddr::is_ipv4)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, format!("{sclang} has no IPv4 address")))?;
    let ws = TcpListener::bind(("127.0.0.1", ws_port)).await?;
    let bridge = Bridge { ws_port: ws.local_addr()?.port() };
    let shared = Arc::new(Shared { token, sclang, on_event: Box::new(on_event), client: Mutex::default() });
    let router = Router::new().fallback(upgrade).with_state(shared);
    tokio::spawn(async move { axum::serve(ws, router).await });
    Ok(bridge)
}

struct Shared {
    token: String,
    sclang: SocketAddr,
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

async fn upgrade(
    State(shared): State<Arc<Shared>>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Response {
    let Ok(upgrade) = upgrade else {
        return StatusCode::UPGRADE_REQUIRED.into_response();
    };
    let origin = headers.get(header::ORIGIN).map(|origin| origin.to_str().unwrap_or_default());
    let token = query.get("token").map_or("", String::as_str);
    let rejected = if !same_token(token.as_bytes(), shared.token.as_bytes()) {
        Some("wrong token".to_owned())
    } else if !origin_allowed(origin) {
        Some(format!("origin {}", origin.unwrap_or_default()))
    } else {
        None
    };
    if let Some(reason) = rejected {
        shared.emit(Event::ClientRejected(reason));
        return StatusCode::FORBIDDEN.into_response();
    }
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

/// Whether `given` is `expected`, in a time that does not depend on where they differ.
fn same_token(given: &[u8], expected: &[u8]) -> bool {
    given.len() == expected.len() && given.iter().zip(expected).fold(0, |diff, (a, b)| diff | (a ^ b)) == 0
}

/// Whether a page of `origin` may connect: no origin, the Tauri app and local pages.
fn origin_allowed(origin: Option<&str>) -> bool {
    let Some(origin) = origin else { return true };
    let origin = origin.to_ascii_lowercase();
    let Some((scheme, authority)) = origin.split_once("://") else { return false };
    let host = authority.split_once(':').map_or(authority, |(host, _)| host);
    match scheme {
        "tauri" => host == "localhost",
        "http" | "https" => matches!(host, "localhost" | "127.0.0.1" | "tauri.localhost"),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use futures_util::{SinkExt, StreamExt};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::mpsc::{self, UnboundedReceiver};
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::{self, Message as WsMessage};
    use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

    use super::*;

    const TOKEN: &str = "f00d";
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
        let (tx, events) = mpsc::unbounded_channel();
        let bridge = start(&format!("127.0.0.1:{sclang}"), 0, TOKEN.into(), move |event| drop(tx.send(event))).await.unwrap();
        Bench { bridge, events }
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

        async fn connect(&self, token: &str, origin: Option<&str>) -> Result<Client, tungstenite::Error> {
            let url = format!("ws://127.0.0.1:{}/?token={token}", self.bridge.ws_port);
            let mut request = url.into_client_request().unwrap();
            if let Some(origin) = origin {
                request.headers_mut().insert(header::ORIGIN, origin.parse().unwrap());
            }
            Ok(connect_async(request).await?.0)
        }

        /// A client that the bridge accepted.
        async fn client(&mut self) -> Client {
            let client = self.connect(TOKEN, None).await.unwrap();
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
    async fn a_wrong_token_or_a_foreign_origin_gets_403_and_the_app_and_local_pages_get_in() {
        let mut b = started(57_999).await;
        for (token, origin) in [("beef", None), (TOKEN, Some("https://evil.example"))] {
            match b.connect(token, origin).await {
                Err(tungstenite::Error::Http(response)) => assert_eq!(response.status(), StatusCode::FORBIDDEN),
                Err(error) => panic!("{token} {origin:?}: {error}"),
                Ok(_) => panic!("{token} {origin:?} got in"),
            }
        }
        let origins = ["tauri://localhost", "http://tauri.localhost", "http://localhost:1420", "http://127.0.0.1:5173"];
        for origin in [None].into_iter().chain(origins.map(Some)) {
            let mut client = b.connect(TOKEN, origin).await.unwrap_or_else(|error| panic!("{origin:?}: {error}"));
            b.next(Event::ClientConnected).await;
            client.close(None).await.unwrap();
            b.next(Event::ClientClosed).await;
        }
        for origin in ["null", "file://", "tauri://evil", "http://localhost.evil.example", "http://192.168.1.10:1420"] {
            assert!(!origin_allowed(Some(origin)), "{origin}");
        }
    }

    #[tokio::test]
    async fn plain_http_gets_426() {
        let b = started(57_999).await;
        let mut stream = TcpStream::connect(("127.0.0.1", b.bridge.ws_port)).await.unwrap();
        stream.write_all(b"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").await.unwrap();
        let mut response = String::new();
        timeout(WAIT, stream.read_to_string(&mut response)).await.unwrap().unwrap();
        assert!(response.starts_with("HTTP/1.1 426"), "{response}");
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
