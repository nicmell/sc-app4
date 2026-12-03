//! The bridge between one WebSocket client and one connection of sclang. `bridge/bridge.ts` of
//! the sclang-rpc package is the same bridge in Node, and the README of that package holds the
//! contract that both follow.

use std::collections::HashMap;
use std::fmt;
use std::io;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::ws::rejection::WebSocketUpgradeRejection;
use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio::time::{sleep, timeout};

/// Close code of the client while sclang is not connected, or after sclang connected again.
pub const CLOSE_SCLANG_GONE: u16 = 4001;
/// Close code of a client that another client replaced.
pub const CLOSE_REPLACED: u16 = 4002;

/// The time a client has to answer the close frame of the bridge.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(5);

/// What happens on the bridge, for its log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    SclangConnected,
    SclangDisconnected,
    ClientConnected,
    ClientClosed,
    ClientRejected(String),
}

impl fmt::Display for Event {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Event::SclangConnected => f.write_str("sclang connected"),
            Event::SclangDisconnected => f.write_str("sclang disconnected"),
            Event::ClientConnected => f.write_str("client connected"),
            Event::ClientClosed => f.write_str("client closed"),
            Event::ClientRejected(reason) => write!(f, "client rejected: {reason}"),
        }
    }
}

/// A running bridge, which stops with the runtime that started it.
pub struct Bridge {
    pub sclang_port: u16,
    pub ws_port: u16,
}

/// Starts a bridge that waits for sclang at `sclang`, such as "127.0.0.1:57130", and for a client
/// on the WebSocket at 127.0.0.1:`ws_port`. Port 0 picks a free port.
pub async fn start(
    sclang: &str,
    ws_port: u16,
    token: String,
    on_event: impl Fn(Event) + Send + Sync + 'static,
) -> io::Result<Bridge> {
    let tcp = TcpListener::bind(sclang).await?;
    let ws = TcpListener::bind(("127.0.0.1", ws_port)).await?;
    let bridge = Bridge { sclang_port: tcp.local_addr()?.port(), ws_port: ws.local_addr()?.port() };
    let shared = Arc::new(Shared { token, on_event: Box::new(on_event), connections: Mutex::default() });
    tokio::spawn(accept_sclang(shared.clone(), tcp));
    let router = Router::new().fallback(upgrade).with_state(shared);
    tokio::spawn(async move { axum::serve(ws, router).await });
    Ok(bridge)
}

struct Shared {
    token: String,
    on_event: Box<dyn Fn(Event) + Send + Sync>,
    connections: Mutex<Connections>,
}

#[derive(Default)]
struct Connections {
    last_id: u64,
    sclang: Option<Peer<Bytes>>,
    client: Option<Peer<ToClient>>,
}

/// A connection, and the channel of what it has to send.
struct Peer<T> {
    id: u64,
    tx: mpsc::UnboundedSender<T>,
}

enum ToClient {
    Data(Bytes),
    Close(u16, &'static str),
}

impl Connections {
    fn next_id(&mut self) -> u64 {
        self.last_id += 1;
        self.last_id
    }

    fn close_client(&self, code: u16, reason: &'static str) {
        if let Some(client) = &self.client {
            let _ = client.tx.send(ToClient::Close(code, reason));
        }
    }
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, Connections> {
        self.connections.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn emit(&self, event: Event) {
        (self.on_event)(event);
    }

    fn to_client(&self, sclang: u64, bytes: Bytes) {
        let state = self.lock();
        if state.sclang.as_ref().is_some_and(|peer| peer.id == sclang) {
            if let Some(client) = &state.client {
                let _ = client.tx.send(ToClient::Data(bytes));
            }
        }
    }

    fn to_sclang(&self, client: u64, bytes: Bytes) {
        let state = self.lock();
        if state.client.as_ref().is_some_and(|peer| peer.id == client) {
            if let Some(sclang) = &state.sclang {
                let _ = sclang.tx.send(bytes);
            }
        }
    }

    fn sclang_gone(&self, id: u64) {
        let mut state = self.lock();
        if !state.sclang.as_ref().is_some_and(|peer| peer.id == id) {
            return;
        }
        state.sclang = None;
        state.close_client(CLOSE_SCLANG_GONE, "sclang is not connected");
        drop(state);
        self.emit(Event::SclangDisconnected);
    }

    fn client_gone(&self, id: u64) {
        let mut state = self.lock();
        if !state.client.as_ref().is_some_and(|peer| peer.id == id) {
            return;
        }
        state.client = None;
        drop(state);
        self.emit(Event::ClientClosed);
    }
}

async fn accept_sclang(shared: Arc<Shared>, listener: TcpListener) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => drop(tokio::spawn(serve_sclang(shared.clone(), stream))),
            // Such as too many open files: an immediate retry fails the same way.
            Err(_) => sleep(Duration::from_millis(100)).await,
        }
    }
}

async fn serve_sclang(shared: Arc<Shared>, mut stream: TcpStream) {
    let (tx, mut outgoing) = mpsc::unbounded_channel();
    let id = {
        let mut state = shared.lock();
        let id = state.next_id();
        // The old connection ends when its sender drops.
        if state.sclang.replace(Peer { id, tx }).is_some() {
            state.close_client(CLOSE_SCLANG_GONE, "sclang connected again");
        }
        id
    };
    shared.emit(Event::SclangConnected);
    let (mut reader, mut writer) = stream.split();
    let mut buffer = vec![0; 64 * 1024];
    loop {
        tokio::select! {
            read = reader.read(&mut buffer) => match read {
                Ok(0) | Err(_) => break,
                Ok(size) => shared.to_client(id, Bytes::copy_from_slice(&buffer[..size])),
            },
            bytes = outgoing.recv() => match bytes {
                Some(bytes) => {
                    if writer.write_all(&bytes).await.is_err() {
                        break;
                    }
                }
                None => return,
            },
        }
    }
    shared.sclang_gone(id);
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
    let (tx, mut commands) = mpsc::unbounded_channel();
    let id = {
        let mut state = shared.lock();
        state.sclang.is_some().then(|| {
            let id = state.next_id();
            if let Some(old) = state.client.replace(Peer { id, tx }) {
                let _ = old.tx.send(ToClient::Close(CLOSE_REPLACED, "another client connected"));
            }
            id
        })
    };
    let Some(id) = id else {
        close(&mut socket, CLOSE_SCLANG_GONE, "sclang is not connected").await;
        return;
    };
    shared.emit(Event::ClientConnected);
    loop {
        tokio::select! {
            message = socket.recv() => match message {
                Some(Ok(Message::Binary(bytes))) => shared.to_sclang(id, bytes),
                Some(Ok(Message::Text(text))) => shared.to_sclang(id, Bytes::copy_from_slice(text.as_str().as_bytes())),
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                Some(Ok(Message::Close(_)) | Err(_)) | None => break,
            },
            command = commands.recv() => match command {
                Some(ToClient::Data(bytes)) => {
                    if socket.send(Message::Binary(bytes)).await.is_err() {
                        break;
                    }
                }
                Some(ToClient::Close(code, reason)) => {
                    close(&mut socket, code, reason).await;
                    break;
                }
                None => break,
            },
        }
    }
    shared.client_gone(id);
}

/// Sends a close frame, and waits for the answer of the client or the end of the connection.
async fn close(socket: &mut WebSocket, code: u16, reason: &'static str) {
    let frame = CloseFrame { code, reason: Utf8Bytes::from_static(reason) };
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
    use tokio::sync::mpsc::UnboundedReceiver;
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

    async fn started() -> Bench {
        let (tx, events) = mpsc::unbounded_channel();
        let bridge = start("127.0.0.1:0", 0, TOKEN.into(), move |event| drop(tx.send(event))).await.unwrap();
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

        /// A fake sclang that the bridge accepted.
        async fn sclang(&mut self) -> TcpStream {
            let stream = TcpStream::connect(("127.0.0.1", self.bridge.sclang_port)).await.unwrap();
            self.next(Event::SclangConnected).await;
            stream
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

    #[tokio::test]
    async fn the_bridge_passes_bytes_both_ways() {
        let mut b = started().await;
        let mut sclang = b.sclang().await;
        let mut client = b.client().await;
        client.send(WsMessage::binary(&b"to sclang"[..])).await.unwrap();
        let mut received = [0; 9];
        timeout(WAIT, sclang.read_exact(&mut received)).await.unwrap().unwrap();
        assert_eq!(&received, b"to sclang");
        sclang.write_all(b"from sclang\n").await.unwrap();
        assert_eq!(binary(&mut client).await, &b"from sclang\n"[..]);
    }

    #[tokio::test]
    async fn a_wrong_token_or_a_foreign_origin_gets_403_and_the_app_and_local_pages_get_in() {
        let mut b = started().await;
        let _sclang = b.sclang().await;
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
    async fn a_client_is_closed_with_4001_while_sclang_is_not_connected() {
        let mut b = started().await;
        let mut early = b.connect(TOKEN, None).await.unwrap();
        assert_eq!(close_code(&mut early).await, CLOSE_SCLANG_GONE);
        let sclang = b.sclang().await;
        let mut client = b.client().await;
        drop(sclang);
        assert_eq!(close_code(&mut client).await, CLOSE_SCLANG_GONE);
        b.next(Event::SclangDisconnected).await;
    }

    #[tokio::test]
    async fn a_new_client_replaces_the_old_one_which_is_closed_with_4002() {
        let mut b = started().await;
        let mut sclang = b.sclang().await;
        let mut first = b.client().await;
        let mut second = b.client().await;
        assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
        sclang.write_all(b"x").await.unwrap();
        assert_eq!(binary(&mut second).await, &b"x"[..]);
    }

    #[tokio::test]
    async fn a_new_connection_of_sclang_replaces_the_old_one_and_closes_the_client_with_4001() {
        let mut b = started().await;
        let mut old = b.sclang().await;
        let mut client = b.client().await;
        let mut fresh = b.sclang().await;
        assert_eq!(timeout(WAIT, old.read(&mut [0; 1])).await.unwrap().unwrap(), 0, "the old connection is open");
        assert_eq!(close_code(&mut client).await, CLOSE_SCLANG_GONE);
        let mut next = b.client().await;
        fresh.write_all(b"y").await.unwrap();
        assert_eq!(binary(&mut next).await, &b"y"[..]);
    }

    #[tokio::test]
    async fn plain_http_gets_426() {
        let b = started().await;
        let mut stream = TcpStream::connect(("127.0.0.1", b.bridge.ws_port)).await.unwrap();
        stream.write_all(b"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").await.unwrap();
        let mut response = String::new();
        timeout(WAIT, stream.read_to_string(&mut response)).await.unwrap().unwrap();
        assert!(response.starts_with("HTTP/1.1 426"), "{response}");
    }
}
