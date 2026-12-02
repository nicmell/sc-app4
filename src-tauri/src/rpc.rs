use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Error of a bridge request, sent by sclang or decided by this client.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RpcError {
    pub code: i64,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

impl RpcError {
    pub fn new(code: i64, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            data: None,
        }
    }
}

pub const COMPILE_ERROR: i64 = -32001;
pub const NOT_CONNECTED: i64 = -32010;
pub const TIMEOUT: i64 = -32011;
pub const DISCONNECTED: i64 = -32012;

pub type Reply = Result<Value, RpcError>;

/// Client side of the bridge: sends requests over the TCP connection that sclang opened, and
/// routes each response to the caller that waits for it.
pub struct Rpc {
    token: String,
    next_id: AtomicU64,
    writer: Mutex<Option<TcpStream>>,
    pending: Mutex<HashMap<String, Sender<Reply>>>,
    #[cfg(test)]
    null_id: Mutex<Option<Sender<Value>>>,
}

impl Rpc {
    pub fn new(token: String) -> Self {
        Self {
            token,
            next_id: AtomicU64::new(1),
            writer: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            #[cfg(test)]
            null_id: Mutex::new(None),
        }
    }

    /// Serves one connection of sclang until it closes: responses go to their callers, and
    /// notifications to `notify`.
    pub fn serve(&self, stream: TcpStream, mut notify: impl FnMut(String, Value)) {
        *lock(&self.writer) = stream.try_clone().ok();
        for line in BufReader::new(stream).split(b'\n') {
            let Ok(line) = line else { break };
            let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                continue;
            };
            if message.get("id").is_some() {
                self.dispatch(&message);
            } else if let Some(method) = message.get("method").and_then(Value::as_str) {
                notify(method.to_owned(), message.get("params").cloned().unwrap_or(Value::Null));
            }
        }
        // Drop the writer before failing the pending requests, so no request can slip in between.
        *lock(&self.writer) = None;
        for (_, waiter) in lock(&self.pending).drain() {
            let _ = waiter.send(Err(RpcError::new(DISCONNECTED, "the connection with sclang closed before the response")));
        }
    }

    /// True while sclang's connection is open.
    pub fn connected(&self) -> bool {
        lock(&self.writer).is_some()
    }

    /// Sends `method` with `params` as a notification: sclang gives no response.
    pub fn notify(&self, method: &str, params: Value) -> Result<(), RpcError> {
        let message = json!({ "jsonrpc": "2.0", "method": method, "params": params });
        self.write(&self.token, message.to_string().as_bytes())
    }

    /// Sends `method` with `params` and waits up to `timeout` for the response.
    pub fn request(&self, method: &str, params: Option<Value>, timeout: Duration) -> Reply {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed).to_string();
        let mut request = json!({ "jsonrpc": "2.0", "id": id, "method": method });
        if let Some(params) = params {
            request["params"] = params;
        }
        let (waiter, response) = mpsc::channel();
        lock(&self.pending).insert(id.clone(), waiter);
        if let Err(error) = self.write(&self.token, request.to_string().as_bytes()) {
            lock(&self.pending).remove(&id);
            return Err(error);
        }
        match response.recv_timeout(timeout) {
            Ok(reply) => reply,
            Err(RecvTimeoutError::Timeout) => {
                lock(&self.pending).remove(&id);
                Err(RpcError::new(TIMEOUT, format!("no response from sclang within {} s", timeout.as_secs_f64())))
            }
            Err(RecvTimeoutError::Disconnected) => {
                Err(RpcError::new(DISCONNECTED, "the connection with sclang closed before the response"))
            }
        }
    }

    fn write(&self, token: &str, json: &[u8]) -> Result<(), RpcError> {
        let mut writer = lock(&self.writer);
        let stream = writer
            .as_mut()
            .ok_or_else(|| RpcError::new(NOT_CONNECTED, "the bridge with sclang is not connected"))?;
        stream
            .write_all(&frame(token, json))
            .map_err(|e| RpcError::new(DISCONNECTED, format!("cannot write to sclang: {e}")))
    }

    fn dispatch(&self, message: &Value) {
        let Some(id) = message["id"].as_str() else {
            #[cfg(test)]
            if let Some(waiter) = lock(&self.null_id).take() {
                let _ = waiter.send(message.clone());
            }
            return;
        };
        let Some(waiter) = lock(&self.pending).remove(id) else { return };
        let reply = match message.get("error") {
            Some(error) => Err(serde_json::from_value(error.clone())
                .unwrap_or_else(|_| RpcError::new(-32000, error.to_string()))),
            None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
        };
        let _ = waiter.send(reply);
    }

    /// Sends `json` as it is, with `token`, and waits for the next response whose id is null.
    #[cfg(test)]
    pub fn send_raw(&self, token: &str, json: &str, timeout: Duration) -> Option<Value> {
        let (waiter, response) = mpsc::channel();
        *lock(&self.null_id) = Some(waiter);
        self.write(token, json.as_bytes()).ok()?;
        response.recv_timeout(timeout).ok()
    }

    #[cfg(test)]
    pub fn token(&self) -> &str {
        &self.token
    }
}

/// A request as sclang reads it from TCP: a big-endian u32 length, then the OSC message
/// `/tauri/ipc` with type tags `,sb`, the token and the JSON as a blob.
pub fn frame(token: &str, json: &[u8]) -> Vec<u8> {
    let mut packet = Vec::new();
    for text in ["/tauri/ipc", ",sb", token] {
        packet.extend_from_slice(text.as_bytes());
        packet.push(0);
        pad(&mut packet);
    }
    packet.extend_from_slice(&(json.len() as u32).to_be_bytes());
    packet.extend_from_slice(json);
    pad(&mut packet);
    let mut frame = (packet.len() as u32).to_be_bytes().to_vec();
    frame.extend(packet);
    frame
}

fn pad(bytes: &mut Vec<u8>) {
    while bytes.len() % 4 != 0 {
        bytes.push(0);
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use std::io::Read;
    use std::net::TcpListener;
    use std::sync::Arc;
    use std::thread;

    use super::*;

    /// The Rust end and the sclang end of a local TCP connection.
    fn connection() -> (TcpStream, TcpStream) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let sclang = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        (listener.accept().unwrap().0, sclang)
    }

    /// Reads one frame the way sclang does, and returns its token and JSON.
    fn read_request(stream: &mut TcpStream) -> (String, Value) {
        let mut length = [0; 4];
        stream.read_exact(&mut length).unwrap();
        let mut packet = vec![0; u32::from_be_bytes(length) as usize];
        stream.read_exact(&mut packet).unwrap();
        let mut at = 0;
        let mut string = || {
            let end = at + packet[at..].iter().position(|&b| b == 0).unwrap();
            let text = String::from_utf8(packet[at..end].to_vec()).unwrap();
            at = (end + 4) & !3;
            text
        };
        assert_eq!((string(), string()), ("/tauri/ipc".into(), ",sb".into()));
        let token = string();
        let size = u32::from_be_bytes(packet[at..at + 4].try_into().unwrap()) as usize;
        let json = serde_json::from_slice(&packet[at + 4..at + 4 + size]).unwrap();
        (token, json)
    }

    fn reply(stream: &mut TcpStream, message: Value) {
        stream.write_all(format!("{message}\n").as_bytes()).unwrap();
    }

    /// An Rpc that serves `rust` in a thread, with the notifications it receives.
    fn served(rust: TcpStream) -> (Arc<Rpc>, mpsc::Receiver<(String, Value)>) {
        let rpc = Arc::new(Rpc::new("9f2c".into()));
        let (notified, notifications) = mpsc::channel();
        let server = rpc.clone();
        thread::spawn(move || {
            server.serve(rust, move |method, params| {
                let _ = notified.send((method, params));
            })
        });
        // Wait until serve has stored the writer.
        while !rpc.connected() {
            thread::sleep(Duration::from_millis(1));
        }
        (rpc, notifications)
    }

    #[test]
    fn frame_matches_the_research_example() {
        let json = br#"{"jsonrpc":"2.0","id":"7","method":"roots"}"#;
        let expected = "00000048 2f74617572692f6970630000 2c736200 3966326300000000 0000002b";
        let mut hex: String = frame("9f2c", json).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex.len(), 76 * 2);
        let tail = hex.split_off(32 * 2);
        assert_eq!(hex, expected.replace(' ', ""));
        assert_eq!(tail, json.iter().map(|b| format!("{b:02x}")).collect::<String>() + "00");
    }

    #[test]
    fn blob_is_padded_to_four_bytes() {
        for size in 0..8 {
            let frame = frame("t", &vec![b'x'; size]);
            assert_eq!(frame.len() % 4, 0, "size {size}");
            assert_eq!(u32::from_be_bytes(frame[0..4].try_into().unwrap()) as usize, frame.len() - 4);
        }
    }

    #[test]
    fn responses_reach_their_callers_in_any_order() {
        let (rust, mut sclang) = connection();
        let (rpc, _) = served(rust);
        let calls: Vec<_> = ["first", "second"]
            .into_iter()
            .map(|method| {
                let rpc = rpc.clone();
                thread::spawn(move || rpc.request(method, Some(json!({ "n": 1 })), Duration::from_secs(5)))
            })
            .collect();
        let requests = [read_request(&mut sclang), read_request(&mut sclang)];
        for (token, request) in requests.iter().rev() {
            assert_eq!(token, "9f2c");
            assert_eq!(request["params"], json!({ "n": 1 }));
            reply(&mut sclang, json!({ "jsonrpc": "2.0", "id": request["id"], "result": request["method"] }));
        }
        let results: Vec<_> = calls.into_iter().map(|c| c.join().unwrap()).collect();
        assert_eq!(results, [Ok(json!("first")), Ok(json!("second"))]);
    }

    #[test]
    fn errors_become_rpc_errors() {
        let (rust, mut sclang) = connection();
        let (rpc, _) = served(rust);
        let call = thread::spawn(move || rpc.request("eval", None, Duration::from_secs(5)));
        let (_, request) = read_request(&mut sclang);
        assert!(request.get("params").is_none());
        let error = json!({ "code": -32000, "message": "boom", "data": { "class": "Error" } });
        reply(&mut sclang, json!({ "jsonrpc": "2.0", "id": request["id"], "error": error }));
        let mut expected = RpcError::new(-32000, "boom");
        expected.data = Some(json!({ "class": "Error" }));
        assert_eq!(call.join().unwrap(), Err(expected));
    }

    #[test]
    fn notifications_pass_through_and_strangers_are_dropped() {
        let (rust, mut sclang) = connection();
        let (_rpc, notifications) = served(rust);
        reply(&mut sclang, json!({ "jsonrpc": "2.0", "id": "99", "result": 1 }));
        reply(&mut sclang, json!({ "jsonrpc": "2.0", "method": "ready", "params": { "protocol": 3 } }));
        let (method, params) = notifications.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((method.as_str(), params), ("ready", json!({ "protocol": 3 })));
    }

    #[test]
    fn a_notification_has_no_id() {
        let (rust, mut sclang) = connection();
        let (rpc, _) = served(rust);
        rpc.notify("lsp.message", json!({ "message": "{}" })).unwrap();
        let (token, message) = read_request(&mut sclang);
        assert_eq!(token, "9f2c");
        assert_eq!(message, json!({ "jsonrpc": "2.0", "method": "lsp.message", "params": { "message": "{}" } }));
        assert!(lock(&rpc.pending).is_empty());
    }

    #[test]
    fn a_request_without_connection_fails_at_once() {
        let rpc = Rpc::new("t".into());
        assert!(!rpc.connected());
        assert_eq!(rpc.request("hello", None, Duration::from_secs(5)).unwrap_err().code, NOT_CONNECTED);
    }

    #[test]
    fn a_timeout_forgets_the_request() {
        let (rust, mut sclang) = connection();
        let (rpc, _) = served(rust);
        let error = rpc.request("hello", None, Duration::from_millis(100)).unwrap_err();
        assert_eq!(error.code, TIMEOUT);
        assert!(lock(&rpc.pending).is_empty());
        let (_, late) = read_request(&mut sclang);
        reply(&mut sclang, json!({ "jsonrpc": "2.0", "id": late["id"], "result": 1 }));
        let next = thread::spawn(move || rpc.request("hello", None, Duration::from_secs(5)));
        let (_, request) = read_request(&mut sclang);
        reply(&mut sclang, json!({ "jsonrpc": "2.0", "id": request["id"], "result": 2 }));
        assert_eq!(next.join().unwrap(), Ok(json!(2)));
    }

    #[test]
    fn a_closed_connection_fails_waiting_and_later_requests() {
        let (rust, mut sclang) = connection();
        let (rpc, _) = served(rust);
        let waiting = rpc.clone();
        let call = thread::spawn(move || waiting.request("hello", None, Duration::from_secs(5)));
        read_request(&mut sclang);
        drop(sclang);
        assert_eq!(call.join().unwrap().unwrap_err().code, DISCONNECTED);
        assert!(!rpc.connected());
        assert_eq!(rpc.request("hello", None, Duration::from_secs(5)).unwrap_err().code, NOT_CONNECTED);
    }
}
