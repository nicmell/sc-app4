//! The channel of the language server: sclang dials a TCP port of the bridge, and the client of the WebSocket
//! reaches the LanguageServer quark through the messages `/lsp`. `docs/bridge.md` holds its rules.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::body::Bytes;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

use crate::bridge::{Event, stopped};

/// The longest header of a message of sclang.
const MAX_HEADER: usize = 1024;

/// The longest message of sclang, as the longest message of the WebSocket in axum.
const MAX_BODY: usize = 64 << 20;

/// What the client of the channel gets from it.
pub enum ToClient {
    /// The body of a message of the language server.
    Message(Bytes),
    /// The connection of sclang ended, as at a recompile.
    SclangGone,
}

/// The connection of sclang and the client of the WebSocket, which the channel joins.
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
    /// The client: its id, and the queue of what it gets.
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
                    let state = self.lock();
                    if state.is_sclang(id) {
                        for body in bodies {
                            state.tell_client(ToClient::Message(body));
                        }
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

    /// Makes the caller the client of the channel, in place of the client before it, whose packets go. Returns its id,
    /// and the queue of what it gets.
    pub fn attach(&self) -> (u64, mpsc::UnboundedReceiver<ToClient>) {
        let (events, received) = mpsc::unbounded_channel();
        let mut state = self.lock();
        let id = state.next_id();
        state.queue.clear();
        state.client = Some((id, events));
        (id, received)
    }

    /// Ends the client `id`, and drops its packets, unless another client took its place.
    pub fn detach(&self, id: u64) {
        let mut state = self.lock();
        if state.is_client(id) {
            state.client = None;
            state.queue.clear();
        }
    }

    /// Drops the packets that wait for sclang, as when sclang stops.
    pub fn drop_queue(&self) {
        self.lock().queue.clear();
    }

    /// Sends `message`, a message `/lsp` of the client `id`, to sclang, or queues it until sclang connects, if `id` is
    /// the client.
    pub fn to_sclang(&self, id: u64, message: &[u8]) {
        let mut state = self.lock();
        if !state.is_client(id) {
            return;
        }
        let packet = packet(message);
        match &state.sclang {
            Some((_, writer)) => {
                let _ = writer.send(packet);
            }
            None => state.queue.push_back(packet),
        }
    }
}

/// `message` as sclang reads an OSC message over TCP: after its length in 4 bytes, big-endian.
fn packet(message: &[u8]) -> Bytes {
    let mut packet = Vec::with_capacity(4 + message.len());
    packet.extend_from_slice(&(message.len() as u32).to_be_bytes());
    packet.extend_from_slice(message);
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
    use crate::bridge::{CLOSE_REPLACED, Options, start};
    use crate::osc::{self, Argument, decode};

    const WAIT: Duration = Duration::from_secs(5);

    type Client = WebSocketStream<MaybeTlsStream<TcpStream>>;

    struct Bench {
        port: u16,
        lsp_port: u16,
    }

    /// A bridge with the channel, on free ports. sclang is a UDP port where nothing listens.
    async fn started() -> Bench {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let lsp = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let lsp_port = lsp.local_addr().unwrap().port();
        let options = Options {
            listener,
            sclang: "127.0.0.1:57999".into(),
            sclang_path: "/nowhere/sclang".into(),
            echo: false,
            routes: axum::Router::new(),
            lsp: Some(lsp),
            files: None,
        };
        let bridge = start(options, |_| {}).await.unwrap();
        Bench { port: bridge.port, lsp_port }
    }

    /// A client of the bridge, once the start of its sclang failed: the path of sclang leads nowhere. That failure
    /// drops the messages that wait for the language server, so a test sends them after it.
    async fn client(b: &Bench) -> Client {
        let mut client = connect_async(format!("ws://127.0.0.1:{}/", b.port)).await.unwrap().0;
        loop {
            match timeout(WAIT, client.next()).await.expect("the /stop of the failed start") {
                Some(Ok(WsMessage::Binary(bytes))) if decode(&bytes).0 == "/stop" => return client,
                Some(Ok(WsMessage::Binary(_))) => continue,
                other => panic!("not a binary message: {other:?}"),
            }
        }
    }

    async fn sclang(b: &Bench) -> TcpStream {
        TcpStream::connect(("127.0.0.1", b.lsp_port)).await.unwrap()
    }

    /// Sends `json` to the language server, as the message `/lsp` of the page.
    async fn send(client: &mut Client, json: &str) {
        client.send(WsMessage::binary(osc::with_blob("/lsp", json.as_bytes()))).await.unwrap();
    }

    /// The JSON in the next packet that the fake sclang reads, which must be `/lsp ,b` after its length.
    async fn read_packet(sclang: &mut TcpStream) -> Vec<u8> {
        let mut size = [0; 4];
        timeout(WAIT, sclang.read_exact(&mut size)).await.expect("a packet").unwrap();
        let mut packet = vec![0; u32::from_be_bytes(size) as usize];
        timeout(WAIT, sclang.read_exact(&mut packet)).await.expect("the rest of a packet").unwrap();
        match decode(&packet) {
            (address, Argument::Blob(json)) if address == "/lsp" => json,
            other => panic!("not /lsp ,b: {other:?}"),
        }
    }

    /// `json` as the LanguageServer quark writes it: a header, then the JSON with a newline.
    fn framed(json: &str) -> Vec<u8> {
        format!("Content-Length: {}\r\n\r\n{json}\n", json.len() + 1).into_bytes()
    }

    /// The next message of the channel of the language server to the page, as its address and its argument. The
    /// messages of the other channels go: the page started a sclang whose path leads nowhere.
    async fn received(client: &mut Client) -> (String, Argument) {
        loop {
            match timeout(WAIT, client.next()).await.expect("a message") {
                Some(Ok(WsMessage::Binary(bytes))) => {
                    let (address, argument) = decode(&bytes);
                    if address.starts_with("/lsp") {
                        return (address, argument);
                    }
                }
                other => panic!("not a binary message: {other:?}"),
            }
        }
    }

    /// The JSON of the next message of the language server, which must be `/lsp ,b`.
    async fn message(client: &mut Client) -> String {
        match received(client).await {
            (address, Argument::Blob(json)) if address == "/lsp" => String::from_utf8(json).unwrap(),
            other => panic!("not /lsp ,b: {other:?}"),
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

    #[test]
    fn a_message_for_sclang_comes_after_its_length() {
        let message = osc::with_blob("/lsp", b"{}");
        assert_eq!(&packet(&message)[..], b"\0\0\0\x14/lsp\0\0\0\0,b\0\0\0\0\0\x02{}\0\0");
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
    fn a_client_that_another_one_replaced_sends_nothing_to_sclang_and_its_packets_go() {
        let channel = Channel { state: Mutex::default(), on_event: Arc::new(|_: Event| {}), stopping: watch::channel(false).1 };
        let (old, _old_events) = channel.attach();
        channel.to_sclang(old, b"before");
        let (new, _new_events) = channel.attach();
        channel.to_sclang(old, b"old");
        channel.to_sclang(new, b"new");
        assert_eq!(channel.lock().queue, [packet(b"new")]);
        channel.detach(old);
        assert_eq!(channel.lock().queue, [packet(b"new")]);
        channel.detach(new);
        assert!(channel.lock().queue.is_empty() && channel.lock().client.is_none());
    }

    #[tokio::test]
    async fn the_messages_pass_both_ways() {
        let b = started().await;
        let mut sclang = sclang(&b).await;
        let mut client = client(&b).await;
        send(&mut client, r#"{"id":1,"method":"textDocument/hover"}"#).await;
        assert_eq!(read_packet(&mut sclang).await, br#"{"id":1,"method":"textDocument/hover"}"#);
        let two = [framed(r#"{"id":1}"#), framed(r#"{"method":"x"}"#)].concat();
        sclang.write_all(&two).await.unwrap();
        assert_eq!(message(&mut client).await, "{\"id\":1}\n");
        assert_eq!(message(&mut client).await, "{\"method\":\"x\"}\n");
        let split = framed(r#"{"id":2}"#);
        for piece in split.chunks(5) {
            sclang.write_all(piece).await.unwrap();
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(message(&mut client).await, "{\"id\":2}\n");
    }

    #[tokio::test]
    async fn a_message_of_100_kb_passes_whole_both_ways() {
        let b = started().await;
        let mut sclang = sclang(&b).await;
        let mut client = client(&b).await;
        let large = format!(r#"{{"text":"{}"}}"#, "a".repeat(100_000));
        send(&mut client, &large).await;
        assert_eq!(read_packet(&mut sclang).await, large.as_bytes());
        sclang.write_all(&framed(&large)).await.unwrap();
        assert_eq!(message(&mut client).await, format!("{large}\n"));
    }

    #[tokio::test]
    async fn a_message_of_the_client_of_20_mb_passes_whole() {
        let b = started().await;
        let mut sclang = sclang(&b).await;
        let mut client = client(&b).await;
        let large = format!(r#"{{"text":"{}"}}"#, "a".repeat(20 << 20));
        send(&mut client, &large).await;
        assert!(read_packet(&mut sclang).await == large.as_bytes(), "the message changed on its way");
    }

    #[tokio::test]
    async fn the_messages_before_sclang_connects_wait_in_order() {
        let b = started().await;
        let mut client = client(&b).await;
        for id in 1..=3 {
            send(&mut client, &format!(r#"{{"id":{id}}}"#)).await;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        let mut sclang = sclang(&b).await;
        for id in 1..=3 {
            assert_eq!(read_packet(&mut sclang).await, format!(r#"{{"id":{id}}}"#).as_bytes());
        }
    }

    #[tokio::test]
    async fn a_new_client_drops_the_messages_of_the_old_one_and_gets_the_language_server() {
        let b = started().await;
        let mut first = client(&b).await;
        send(&mut first, r#"{"id":1}"#).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        let mut second = client(&b).await;
        assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
        send(&mut second, r#"{"id":2}"#).await;
        let mut sclang = sclang(&b).await;
        assert_eq!(read_packet(&mut sclang).await, br#"{"id":2}"#);
        sclang.write_all(&framed(r#"{"id":2}"#)).await.unwrap();
        assert_eq!(message(&mut second).await, "{\"id\":2}\n");
    }

    #[tokio::test]
    async fn a_second_connection_is_closed_while_sclang_is_connected_and_sclang_keeps_the_channel() {
        let b = started().await;
        let mut sclang_one = sclang(&b).await;
        let mut page = client(&b).await;
        send(&mut page, r#"{"id":1}"#).await;
        assert_eq!(read_packet(&mut sclang_one).await, br#"{"id":1}"#);
        let mut stray = sclang(&b).await;
        let mut byte = [0; 1];
        assert_eq!(timeout(WAIT, stray.read(&mut byte)).await.expect("the end of the stray").unwrap(), 0);
        send(&mut page, r#"{"id":2}"#).await;
        assert_eq!(read_packet(&mut sclang_one).await, br#"{"id":2}"#);
        sclang_one.write_all(&framed(r#"{"id":2}"#)).await.unwrap();
        assert_eq!(message(&mut page).await, "{\"id\":2}\n");
    }

    #[tokio::test]
    async fn the_end_of_the_connection_of_sclang_sends_lsp_closed_and_the_websocket_stays_open() {
        let b = started().await;
        let sclang_one = sclang(&b).await;
        let mut page = client(&b).await;
        // The client connects before the drop, so the bridge has the connection of sclang already.
        tokio::time::sleep(Duration::from_millis(50)).await;
        drop(sclang_one);
        assert_eq!(received(&mut page).await, ("/lsp/closed".into(), Argument::None));
        let mut sclang_two = sclang(&b).await;
        send(&mut page, r#"{"id":3}"#).await;
        assert_eq!(read_packet(&mut sclang_two).await, br#"{"id":3}"#);
    }
}
