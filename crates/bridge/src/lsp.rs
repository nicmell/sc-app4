//! The channel of the language server: sclang dials a TCP port of the bridge, and the page reaches
//! the LanguageServer quark through the WebSocket at `/lsp`. `docs/bridge.md` holds its rules.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::ws::{Message, Utf8Bytes, WebSocket};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

use crate::bridge::{CLOSE_REPLACED, CLOSE_STOPPED, Event, close, stopped};

/// Close code of the client of `/lsp` when the connection of sclang ends.
pub const CLOSE_GONE: u16 = 1011;

/// The longest header of a message of sclang.
const MAX_HEADER: usize = 1024;

/// The longest message of sclang, as the longest message of the WebSocket in axum.
const MAX_BODY: usize = 64 << 20;

/// What the current client of `/lsp` gets from the channel.
enum ToClient {
    Message(Utf8Bytes),
    SclangGone,
    Replaced,
}

/// The connection of sclang and the client of `/lsp`, which the channel joins.
pub struct Channel {
    state: Mutex<State>,
    on_event: Arc<dyn Fn(Event) + Send + Sync>,
    /// True once the bridge stops.
    stopping: watch::Receiver<bool>,
}

#[derive(Default)]
struct State {
    last_id: u64,
    /// The connection of sclang: its id, and the queue of its writer.
    sclang: Option<(u64, mpsc::UnboundedSender<Bytes>)>,
    /// The packets of the client that wait for sclang.
    queue: VecDeque<Bytes>,
    /// The client of `/lsp`: its id, and the queue of its events.
    client: Option<(u64, mpsc::UnboundedSender<ToClient>)>,
}

impl State {
    fn next_id(&mut self) -> u64 {
        self.last_id += 1;
        self.last_id
    }

    fn is_sclang(&self, id: u64) -> bool {
        self.sclang.as_ref().is_some_and(|(current, _)| *current == id)
    }

    fn is_client(&self, id: u64) -> bool {
        self.client.as_ref().is_some_and(|(current, _)| *current == id)
    }

    fn tell_client(&self, event: ToClient) {
        if let Some((.., events)) = &self.client {
            let _ = events.send(event);
        }
    }
}

impl Channel {
    /// Starts the channel, which takes each connection of sclang on `listener` until the bridge stops. Returns the
    /// channel and the task that owns `listener`.
    pub fn start(
        listener: TcpListener,
        on_event: Arc<dyn Fn(Event) + Send + Sync>,
        stopping: watch::Receiver<bool>,
    ) -> (Arc<Channel>, JoinHandle<()>) {
        let channel = Arc::new(Channel { state: Mutex::default(), on_event, stopping });
        let accepting = channel.clone();
        let task = tokio::spawn(async move {
            let mut stopping = accepting.stopping.clone();
            loop {
                tokio::select! {
                    accepted = listener.accept() => match accepted {
                        Ok((stream, _)) => accepting.connect(stream),
                        Err(error) => {
                            (accepting.on_event)(Event::LspAcceptFailed(error.to_string()));
                            // Without a pause, an error that lasts, such as EMFILE, spins this loop.
                            tokio::time::sleep(Duration::from_secs(1)).await;
                        }
                    },
                    () = stopped(&mut stopping) => break,
                }
            }
        });
        (channel, task)
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Makes `stream` the connection of sclang, and sends it the queue. While a connection of sclang
    /// is open, it closes `stream` instead.
    fn connect(self: &Arc<Self>, stream: TcpStream) {
        let mut state = self.lock();
        if state.sclang.is_some() {
            drop(state);
            drop(stream);
            return (self.on_event)(Event::LspRefused);
        }
        let (reader, mut writer) = stream.into_split();
        let (to_sclang, mut packets) = mpsc::unbounded_channel::<Bytes>();
        let id = state.next_id();
        for packet in state.queue.drain(..) {
            let _ = to_sclang.send(packet);
        }
        state.sclang = Some((id, to_sclang));
        drop(state);
        let channel = self.clone();
        tokio::spawn(async move { channel.read(id, reader).await });
        (self.on_event)(Event::LspConnected);
        let mut stopping = self.stopping.clone();
        tokio::spawn(async move {
            let write = async {
                while let Some(packet) = packets.recv().await {
                    if writer.write_all(&packet).await.is_err() {
                        break;
                    }
                }
            };
            // A sclang that reads no more blocks the write: the stop ends it, and the connection closes.
            tokio::select! {
                () = write => {}
                () = stopped(&mut stopping) => {}
            }
        });
    }

    /// Reads the messages of the connection `id` of sclang, until it ends or the bridge stops, and sends them to the
    /// client.
    async fn read(&self, id: u64, mut reader: tokio::net::tcp::OwnedReadHalf) {
        let mut decoder = ContentLengthDecoder::default();
        let mut buffer = vec![0; 65_536];
        let mut stopping = self.stopping.clone();
        let mut gone = true;
        loop {
            let size = tokio::select! {
                read = reader.read(&mut buffer) => match read {
                    Ok(0) | Err(_) => break,
                    Ok(size) => size,
                },
                // The client then closes with 1001 itself.
                () = stopped(&mut stopping) => {
                    gone = false;
                    break;
                }
            };
            match decoder.push(&buffer[..size]) {
                Ok(bodies) => {
                    for body in bodies {
                        self.to_client(id, body);
                    }
                }
                Err(problem) => {
                    (self.on_event)(Event::LspInvalid(problem));
                    break;
                }
            }
        }
        let mut state = self.lock();
        if !state.is_sclang(id) {
            return;
        }
        // Without its sender, the writer ends and drops its half of the connection.
        state.sclang = None;
        if gone {
            state.tell_client(ToClient::SclangGone);
        }
        drop(state);
        (self.on_event)(Event::LspClosed);
    }

    fn to_client(&self, id: u64, body: Bytes) {
        let text = match String::from_utf8(Vec::from(body)) {
            Ok(text) => Utf8Bytes::from(text),
            Err(_) => return (self.on_event)(Event::LspInvalid("a message that is not UTF-8".into())),
        };
        let state = self.lock();
        if state.is_sclang(id) {
            state.tell_client(ToClient::Message(text));
        }
    }

    /// Sends `packet` to sclang, or queues it until sclang connects, if `client` is the current client.
    fn to_sclang(&self, client: u64, packet: Bytes) {
        let mut state = self.lock();
        if !state.is_client(client) {
            return;
        }
        match &state.sclang {
            Some((_, writer)) => {
                let _ = writer.send(packet);
            }
            None => state.queue.push_back(packet),
        }
    }

    /// Serves a client of `/lsp`, until it closes, another client replaces it, the language server goes, or the bridge
    /// stops.
    pub async fn serve(self: Arc<Self>, mut socket: WebSocket) {
        let mut stopping = self.stopping.clone();
        let (events, mut received) = mpsc::unbounded_channel();
        let id = {
            let mut state = self.lock();
            let id = state.next_id();
            // The packets that wait belong to the client before.
            state.queue.clear();
            if let Some((_, old)) = state.client.replace((id, events)) {
                let _ = old.send(ToClient::Replaced);
            }
            id
        };
        loop {
            tokio::select! {
                message = socket.recv() => {
                    let bytes = match message {
                        Some(Ok(Message::Text(text))) => Bytes::copy_from_slice(text.as_str().as_bytes()),
                        Some(Ok(Message::Binary(bytes))) => bytes,
                        Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                        Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                    };
                    self.to_sclang(id, osc_lsp_message(&bytes));
                }
                event = received.recv() => match event {
                    Some(ToClient::Message(text)) => {
                        if socket.send(Message::Text(text)).await.is_err() {
                            break;
                        }
                    }
                    Some(ToClient::SclangGone) => {
                        close(&mut socket, CLOSE_GONE, "the language server is gone").await;
                        break;
                    }
                    // The queue ends only after Replaced, which a new client sends.
                    Some(ToClient::Replaced) | None => {
                        close(&mut socket, CLOSE_REPLACED, "another client connected").await;
                        break;
                    }
                },
                () = stopped(&mut stopping) => {
                    close(&mut socket, CLOSE_STOPPED, "the bridge stopped").await;
                    break;
                }
            }
        }
        let mut state = self.lock();
        if state.is_client(id) {
            state.client = None;
            state.queue.clear();
        }
    }
}

/// The packet of `message` for sclang: the OSC message `/lsp` with `message` as a blob, after its
/// length in 4 bytes, big-endian, as sclang reads OSC over TCP.
pub fn osc_lsp_message(message: &[u8]) -> Bytes {
    let size = 8 + 4 + 4 + message.len().next_multiple_of(4);
    let mut packet = Vec::with_capacity(4 + size);
    packet.extend_from_slice(&(size as u32).to_be_bytes());
    packet.extend_from_slice(b"/lsp\0\0\0\0,b\0\0");
    packet.extend_from_slice(&(message.len() as u32).to_be_bytes());
    packet.extend_from_slice(message);
    packet.resize(4 + size, 0);
    Bytes::from(packet)
}

/// Cuts the stream of the LanguageServer quark into the bodies of its messages, each after a header
/// with `Content-Length`.
#[derive(Default)]
pub struct ContentLengthDecoder {
    buffer: Vec<u8>,
}

impl ContentLengthDecoder {
    /// The bodies that `bytes` completes. Fails on a header without a valid `Content-Length`, or over
    /// `MAX_HEADER`, and on a body over `MAX_BODY`.
    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<Bytes>, String> {
        self.buffer.extend_from_slice(bytes);
        let mut bodies = Vec::new();
        loop {
            let head = &self.buffer[..self.buffer.len().min(MAX_HEADER + 4)];
            let Some(end) = head.windows(4).position(|window| window == b"\r\n\r\n") else {
                if head.len() < self.buffer.len() {
                    return Err(format!("a header longer than {MAX_HEADER} bytes"));
                }
                break;
            };
            let header = String::from_utf8_lossy(&self.buffer[..end]);
            let length = header
                .split("\r\n")
                .filter_map(|line| line.split_once(':'))
                .find(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
                .and_then(|(_, value)| value.trim().parse::<usize>().ok())
                .ok_or_else(|| format!("a header without Content-Length: {header:?}"))?;
            if length > MAX_BODY {
                return Err(format!("a message of {length} bytes, over the limit of {MAX_BODY}"));
            }
            let start = end + 4;
            if self.buffer.len() < start + length {
                break;
            }
            bodies.push(Bytes::copy_from_slice(&self.buffer[start..start + length]));
            self.buffer.drain(..start + length);
        }
        Ok(bodies)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use futures_util::{SinkExt, StreamExt};
    use tokio::time::timeout;
    use tokio_tungstenite::tungstenite::Message as WsMessage;
    use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

    use super::*;
    use crate::bridge::{Options, start};

    const WAIT: Duration = Duration::from_secs(5);

    type Client = WebSocketStream<MaybeTlsStream<TcpStream>>;

    struct Bench {
        port: u16,
        lsp_port: u16,
    }

    /// The options of a bridge on a free port, with the channel when `lsp` holds its listener. sclang is a UDP port
    /// where nothing listens.
    fn options(lsp: Option<std::net::TcpListener>) -> Options {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        Options { listener, sclang: "127.0.0.1:57999".into(), routes: axum::Router::new(), lsp, stdio: None, files: None }
    }

    /// A bridge with the channel, on free ports.
    async fn started() -> Bench {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let lsp_port = listener.local_addr().unwrap().port();
        let bridge = start(options(Some(listener)), |_| {}).await.unwrap();
        Bench { port: bridge.port, lsp_port }
    }

    async fn client(b: &Bench) -> Client {
        connect_async(format!("ws://127.0.0.1:{}/lsp", b.port)).await.unwrap().0
    }

    async fn sclang(b: &Bench) -> TcpStream {
        TcpStream::connect(("127.0.0.1", b.lsp_port)).await.unwrap()
    }

    /// The message in the next packet that the fake sclang reads, which must be `/lsp ,b`.
    async fn packet(sclang: &mut TcpStream) -> Vec<u8> {
        let mut size = [0; 4];
        timeout(WAIT, sclang.read_exact(&mut size)).await.expect("a packet").unwrap();
        let mut packet = vec![0; u32::from_be_bytes(size) as usize];
        timeout(WAIT, sclang.read_exact(&mut packet)).await.expect("the rest of a packet").unwrap();
        assert_eq!(&packet[..12], b"/lsp\0\0\0\0,b\0\0");
        let length = u32::from_be_bytes(packet[12..16].try_into().unwrap()) as usize;
        packet[16..16 + length].to_vec()
    }

    /// `json` as the LanguageServer quark writes it: a header, then the JSON with a newline.
    fn framed(json: &str) -> Vec<u8> {
        format!("Content-Length: {}\r\n\r\n{json}\n", json.len() + 1).into_bytes()
    }

    async fn text(client: &mut Client) -> String {
        match timeout(WAIT, client.next()).await.expect("a message") {
            Some(Ok(WsMessage::Text(text))) => text.to_string(),
            other => panic!("not a text message: {other:?}"),
        }
    }

    async fn close_code(client: &mut Client) -> u16 {
        match timeout(WAIT, client.next()).await.expect("a close frame") {
            Some(Ok(WsMessage::Close(Some(frame)))) => frame.code.into(),
            other => panic!("not a close frame: {other:?}"),
        }
    }

    #[test]
    fn a_message_for_sclang_is_an_osc_message_with_a_blob_after_its_length() {
        let packet = osc_lsp_message(b"{}");
        assert_eq!(&packet[..], b"\0\0\0\x14/lsp\0\0\0\0,b\0\0\0\0\0\x02{}\0\0");
    }

    #[test]
    fn the_decoder_cuts_the_stream_at_each_content_length() {
        let mut decoder = ContentLengthDecoder::default();
        let stream = [framed(r#"{"id":1}"#), framed(r#"{"id":2}"#)].concat();
        let (first, rest) = stream.split_at(10);
        assert!(decoder.push(first).unwrap().is_empty());
        let bodies = decoder.push(rest).unwrap();
        assert_eq!(bodies, vec![Bytes::from("{\"id\":1}\n"), Bytes::from("{\"id\":2}\n")]);
        let error = ContentLengthDecoder::default().push(b"Content-Type: x\r\n\r\n{}").unwrap_err();
        assert!(error.contains("Content-Length"), "{error}");
    }

    #[test]
    fn the_decoder_refuses_a_header_or_a_body_over_its_limits() {
        let huge = format!("Content-Length: {}\r\n\r\n", usize::MAX);
        let error = ContentLengthDecoder::default().push(huge.as_bytes()).unwrap_err();
        assert!(error.contains("over the limit"), "{error}");
        let mut decoder = ContentLengthDecoder::default();
        assert!(decoder.push(&[b'a'; MAX_HEADER]).unwrap().is_empty());
        let error = decoder.push(&[b'a'; 5]).unwrap_err();
        assert!(error.contains("a header longer than"), "{error}");
    }

    #[test]
    fn a_client_that_another_one_replaced_sends_nothing_to_sclang() {
        let channel = Channel { state: Mutex::default(), on_event: Arc::new(|_: Event| {}), stopping: watch::channel(false).1 };
        let (events, _received) = mpsc::unbounded_channel();
        channel.lock().client = Some((2, events));
        channel.to_sclang(1, Bytes::from("old"));
        channel.to_sclang(2, Bytes::from("new"));
        assert_eq!(channel.lock().queue, [Bytes::from("new")]);
    }

    #[tokio::test]
    async fn the_messages_pass_both_ways() {
        let b = started().await;
        let mut sclang = sclang(&b).await;
        let mut client = client(&b).await;
        client.send(WsMessage::text(r#"{"id":1,"method":"textDocument/hover"}"#)).await.unwrap();
        assert_eq!(packet(&mut sclang).await, br#"{"id":1,"method":"textDocument/hover"}"#);
        let two = [framed(r#"{"id":1}"#), framed(r#"{"method":"x"}"#)].concat();
        sclang.write_all(&two).await.unwrap();
        assert_eq!(text(&mut client).await, "{\"id\":1}\n");
        assert_eq!(text(&mut client).await, "{\"method\":\"x\"}\n");
        let split = framed(r#"{"id":2}"#);
        for piece in split.chunks(5) {
            sclang.write_all(piece).await.unwrap();
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(text(&mut client).await, "{\"id\":2}\n");
    }

    #[tokio::test]
    async fn a_message_of_100_kb_passes_whole_both_ways() {
        let b = started().await;
        let mut sclang = sclang(&b).await;
        let mut client = client(&b).await;
        let large = format!(r#"{{"text":"{}"}}"#, "a".repeat(100_000));
        client.send(WsMessage::text(large.clone())).await.unwrap();
        assert_eq!(packet(&mut sclang).await, large.as_bytes());
        sclang.write_all(&framed(&large)).await.unwrap();
        assert_eq!(text(&mut client).await, format!("{large}\n"));
    }

    #[tokio::test]
    async fn the_messages_before_sclang_connects_wait_in_order() {
        let b = started().await;
        let mut client = client(&b).await;
        for id in 1..=3 {
            client.send(WsMessage::text(format!(r#"{{"id":{id}}}"#))).await.unwrap();
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        let mut sclang = sclang(&b).await;
        for id in 1..=3 {
            assert_eq!(packet(&mut sclang).await, format!(r#"{{"id":{id}}}"#).as_bytes());
        }
    }

    #[tokio::test]
    async fn a_new_client_replaces_the_old_one_which_is_closed_with_4002() {
        let b = started().await;
        let mut sclang = sclang(&b).await;
        let mut first = client(&b).await;
        let mut second = client(&b).await;
        assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
        sclang.write_all(&framed(r#"{"id":1}"#)).await.unwrap();
        assert_eq!(text(&mut second).await, "{\"id\":1}\n");
    }

    #[tokio::test]
    async fn a_second_connection_is_closed_while_sclang_is_connected_and_sclang_keeps_the_channel() {
        let b = started().await;
        let mut sclang_one = sclang(&b).await;
        let mut page = client(&b).await;
        page.send(WsMessage::text(r#"{"id":1}"#)).await.unwrap();
        assert_eq!(packet(&mut sclang_one).await, br#"{"id":1}"#);
        let mut stray = sclang(&b).await;
        let mut byte = [0; 1];
        assert_eq!(timeout(WAIT, stray.read(&mut byte)).await.expect("the end of the stray").unwrap(), 0);
        page.send(WsMessage::text(r#"{"id":2}"#)).await.unwrap();
        assert_eq!(packet(&mut sclang_one).await, br#"{"id":2}"#);
        sclang_one.write_all(&framed(r#"{"id":2}"#)).await.unwrap();
        assert_eq!(text(&mut page).await, "{\"id\":2}\n");
        drop(sclang_one);
        assert_eq!(close_code(&mut page).await, CLOSE_GONE);
        let mut sclang_two = sclang(&b).await;
        let mut next = client(&b).await;
        next.send(WsMessage::text(r#"{"id":3}"#)).await.unwrap();
        assert_eq!(packet(&mut sclang_two).await, br#"{"id":3}"#);
    }

    #[tokio::test]
    async fn the_end_of_the_connection_of_sclang_closes_the_client_with_1011() {
        let b = started().await;
        let sclang = sclang(&b).await;
        let mut client = client(&b).await;
        // The client connects before the drop, so the bridge has the connection of sclang already.
        tokio::time::sleep(Duration::from_millis(50)).await;
        drop(sclang);
        assert_eq!(close_code(&mut client).await, CLOSE_GONE);
    }

    #[tokio::test]
    async fn without_the_channel_lsp_answers_404_and_the_rpc_still_works() {
        let bridge = start(options(None), |_| {}).await.unwrap();
        let error = connect_async(format!("ws://127.0.0.1:{}/lsp", bridge.port)).await.unwrap_err();
        let tokio_tungstenite::tungstenite::Error::Http(response) = error else { panic!("not an HTTP error: {error:?}") };
        assert_eq!(response.status(), 404);
        assert!(connect_async(format!("ws://127.0.0.1:{}/", bridge.port)).await.is_ok());
    }
}
