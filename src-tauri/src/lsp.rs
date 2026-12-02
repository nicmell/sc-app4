//! The LSP session between the editor's language client and the LanguageServer quark, which
//! sclang runs behind the bridge: `lsp.start` replaces `initialize`, and every other message
//! travels as JSON text, in `lsp.message` notifications to sclang and `lsp` notifications back.

use std::collections::HashMap;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::hub::Hub;
use crate::rpc::{self, Reply, RpcError};
use crate::sclang::Sclang;
use crate::sync::lock;

/// LSP error code of a request that the server did not answer in time.
pub const REQUEST_FAILED: i64 = -32803;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// The first start builds the help index of SCDoc, about 1.5 s on this machine.
const START_TIMEOUT: Duration = Duration::from_secs(30);

/// What the session needs from sclang.
pub trait LspBridge: Send + Sync {
    /// Starts the language server for the client's capabilities and returns the server's.
    fn start(&self, capabilities: Value) -> Reply;
    /// Sends one LSP message, as JSON text, to the language server.
    fn send(&self, message: String) -> Result<(), RpcError>;
}

impl LspBridge for Sclang {
    fn start(&self, capabilities: Value) -> Reply {
        self.rpc("lsp.start", Some(json!({ "capabilities": capabilities })), START_TIMEOUT)
    }

    fn send(&self, message: String) -> Result<(), RpcError> {
        self.notify("lsp.message", json!({ "message": message }))
    }
}

/// The bridge when sclang did not start.
pub struct Unavailable;

impl LspBridge for Unavailable {
    fn start(&self, _: Value) -> Reply {
        Err(RpcError::new(rpc::NOT_CONNECTED, crate::sclang::NOT_RUNNING))
    }

    fn send(&self, _: String) -> Result<(), RpcError> {
        Err(RpcError::new(rpc::NOT_CONNECTED, crate::sclang::NOT_RUNNING))
    }
}

/// Receiver of the messages for the language client, such as the frontend's channel.
pub type LspSink = Box<dyn Fn(Value) + Send + Sync>;

pub struct Lsp {
    bridge: Arc<dyn LspBridge>,
    queue: Mutex<Sender<Value>>,
    timeout: Duration,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    sink: Option<LspSink>,
    capabilities: Option<Value>,
    /// Requests of the client that wait for the server, by id, with their deadline.
    pending: HashMap<String, (Value, Instant)>,
}

impl Lsp {
    /// A session that receives the `lsp` notifications of `hub`.
    pub fn new(bridge: Arc<dyn LspBridge>, hub: &Hub) -> Arc<Self> {
        let lsp = Self::with_timeout(bridge, REQUEST_TIMEOUT);
        let session = Arc::downgrade(&lsp);
        hub.set_lsp_handler(Arc::new(move |params| {
            if let Some(lsp) = session.upgrade() {
                lsp.from_server(params);
            }
        }));
        lsp
    }

    /// A session whose requests fail after `timeout` without a response.
    pub fn with_timeout(bridge: Arc<dyn LspBridge>, timeout: Duration) -> Arc<Self> {
        let (queue, messages) = mpsc::channel();
        let lsp = Arc::new(Self {
            bridge,
            queue: Mutex::new(queue),
            timeout,
            state: Mutex::new(State::default()),
        });
        let weak = Arc::downgrade(&lsp);
        let tick = (timeout / 4).min(Duration::from_millis(250));
        thread::Builder::new()
            .name("lsp-client".into())
            .spawn(move || serve_client(&weak, &messages, tick))
            .expect("spawn the lsp-client thread");
        lsp
    }

    /// Sends the next messages for the client to `sink`, instead of the previous sink. The
    /// requests of the previous client no longer wait for an answer.
    pub fn attach(&self, sink: LspSink) {
        let mut state = self.lock();
        state.sink = Some(sink);
        state.pending.clear();
    }

    /// Queues a message of the client. One thread handles the queue in order.
    pub fn send(&self, message: Value) {
        let _ = lock(&self.queue).send(message);
    }

    /// Handles the params of an `lsp` notification of the bridge.
    pub fn from_server(&self, params: &Value) {
        let Some(Ok(mut message)) = params["message"].as_str().map(serde_json::from_str::<Value>) else {
            return;
        };
        if let Some(object) = message.as_object_mut() {
            // The quark leaves jsonrpc out of its responses.
            object.entry("jsonrpc").or_insert(json!("2.0"));
        }
        if message.get("method").is_none() {
            if let Some(id) = message.get("id") {
                self.lock().pending.remove(&key(id));
            }
        }
        self.to_client(message);
    }

    fn handle(&self, message: Value) {
        let id = message.get("id").cloned();
        match (message.get("method").and_then(Value::as_str), id) {
            (Some("initialize"), Some(id)) => self.initialize(id, message["params"]["capabilities"].clone()),
            (Some("initialized" | "exit"), _) => {}
            (Some("shutdown"), Some(id)) => self.to_client(json!({ "jsonrpc": "2.0", "id": id, "result": null })),
            (Some("$/cancelRequest"), None) => {
                self.lock().pending.remove(&key(&message["params"]["id"]));
                self.forward(message, None);
            }
            (Some(_), Some(id)) => {
                self.lock().pending.insert(key(&id), (id.clone(), Instant::now() + self.timeout));
                self.forward(message, Some(id));
            }
            _ => self.forward(message, None),
        }
    }

    fn initialize(&self, id: Value, capabilities: Value) {
        let saved = self.lock().capabilities.clone();
        match saved.map_or_else(|| self.bridge.start(capabilities), Ok) {
            Ok(capabilities) => {
                self.lock().capabilities = Some(capabilities.clone());
                let result = json!({ "capabilities": capabilities, "serverInfo": { "name": "LanguageServer.quark" } });
                self.to_client(json!({ "jsonrpc": "2.0", "id": id, "result": result }));
            }
            Err(error) => self.fail(id, error.code, &error.message),
        }
    }

    /// Sends `message` to sclang; a request `id` that cannot leave fails at once.
    fn forward(&self, message: Value, id: Option<Value>) {
        if let Err(error) = self.bridge.send(message.to_string()) {
            if let Some(id) = id {
                self.lock().pending.remove(&key(&id));
                self.fail(id, REQUEST_FAILED, &error.message);
            }
        }
    }

    fn expire(&self, now: Instant) {
        let expired: Vec<Value> = {
            let mut state = self.lock();
            let late: Vec<String> = state
                .pending
                .iter()
                .filter(|(_, (_, deadline))| *deadline <= now)
                .map(|(key, _)| key.clone())
                .collect();
            late.iter().filter_map(|key| state.pending.remove(key)).map(|(id, _)| id).collect()
        };
        for id in expired {
            let message = format!("no response from the language server within {} s", self.timeout.as_secs_f64());
            self.fail(id, REQUEST_FAILED, &message);
        }
    }

    fn fail(&self, id: Value, code: i64, message: &str) {
        self.to_client(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }));
    }

    fn to_client(&self, message: Value) {
        if let Some(sink) = &self.lock().sink {
            sink(message);
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        lock(&self.state)
    }
}

fn serve_client(lsp: &Weak<Lsp>, messages: &mpsc::Receiver<Value>, tick: Duration) {
    loop {
        let message = match messages.recv_timeout(tick) {
            Ok(message) => Some(message),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        let Some(lsp) = lsp.upgrade() else { return };
        if let Some(message) = message {
            lsp.handle(message);
        }
        lsp.expire(Instant::now());
    }
}

/// The key of a request id: the quark turns a string of digits into a number.
fn key(id: &Value) -> String {
    match id {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::Receiver;

    use super::*;

    #[derive(Default)]
    struct FakeBridge {
        starts: Mutex<Vec<Value>>,
        sent: Mutex<Vec<String>>,
        fail_start: bool,
        disconnected: bool,
    }

    impl LspBridge for FakeBridge {
        fn start(&self, capabilities: Value) -> Reply {
            self.starts.lock().unwrap().push(capabilities);
            if self.fail_start {
                return Err(RpcError::new(-32000, "the LanguageServer quark is not installed"));
            }
            Ok(json!({ "hoverProvider": {} }))
        }

        fn send(&self, message: String) -> Result<(), RpcError> {
            if self.disconnected {
                return Err(RpcError::new(rpc::NOT_CONNECTED, "the bridge with sclang is not connected"));
            }
            self.sent.lock().unwrap().push(message);
            Ok(())
        }
    }

    fn session(bridge: FakeBridge, timeout: Duration) -> (Arc<FakeBridge>, Arc<Lsp>, Receiver<Value>) {
        let bridge = Arc::new(bridge);
        let lsp = Lsp::with_timeout(bridge.clone(), timeout);
        let (sink, client) = mpsc::channel();
        lsp.attach(Box::new(move |message| {
            let _ = sink.send(message);
        }));
        (bridge, lsp, client)
    }

    fn next(client: &Receiver<Value>) -> Value {
        client.recv_timeout(Duration::from_secs(5)).expect("a message for the client")
    }

    /// Waits until the bridge has `count` messages, and returns them as JSON.
    fn sent(bridge: &FakeBridge, count: usize) -> Vec<Value> {
        let deadline = Instant::now() + Duration::from_secs(5);
        while bridge.sent.lock().unwrap().len() < count {
            assert!(Instant::now() < deadline, "only {:?}", bridge.sent.lock().unwrap());
            thread::sleep(Duration::from_millis(1));
        }
        bridge.sent.lock().unwrap().iter().map(|text| serde_json::from_str(text).unwrap()).collect()
    }

    fn request(id: u64, method: &str) -> Value {
        json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": {} })
    }

    #[test]
    fn initialize_starts_the_server_once() {
        let (bridge, lsp, client) = session(FakeBridge::default(), REQUEST_TIMEOUT);
        let capabilities = json!({ "textDocument": { "hover": {} } });
        lsp.send(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "capabilities": capabilities } }));
        let first = next(&client);
        assert_eq!(first["id"], 1);
        assert_eq!(first["result"]["capabilities"], json!({ "hoverProvider": {} }));
        lsp.send(json!({ "jsonrpc": "2.0", "id": 2, "method": "initialize", "params": { "capabilities": {} } }));
        assert_eq!(next(&client)["result"], first["result"]);
        assert_eq!(*bridge.starts.lock().unwrap(), [capabilities]);
    }

    #[test]
    fn a_failed_start_answers_initialize_with_the_error() {
        let (_, lsp, client) = session(FakeBridge { fail_start: true, ..FakeBridge::default() }, REQUEST_TIMEOUT);
        lsp.send(request(1, "initialize"));
        let answer = next(&client);
        assert_eq!(answer["error"]["code"], -32000, "{answer}");
    }

    #[test]
    fn lifecycle_messages_stay_out_of_sclang() {
        let (bridge, lsp, client) = session(FakeBridge::default(), REQUEST_TIMEOUT);
        lsp.send(json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }));
        lsp.send(request(1, "shutdown"));
        lsp.send(json!({ "jsonrpc": "2.0", "method": "exit" }));
        lsp.send(json!({ "jsonrpc": "2.0", "method": "textDocument/didOpen", "params": {} }));
        assert_eq!(next(&client), json!({ "jsonrpc": "2.0", "id": 1, "result": null }));
        let sent = sent(&bridge, 1);
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["method"], "textDocument/didOpen");
    }

    #[test]
    fn messages_reach_sclang_in_order_and_responses_come_back() {
        let (bridge, lsp, client) = session(FakeBridge::default(), REQUEST_TIMEOUT);
        lsp.send(json!({ "jsonrpc": "2.0", "method": "textDocument/didOpen", "params": {} }));
        lsp.send(request(7, "textDocument/hover"));
        let sent = sent(&bridge, 2);
        assert_eq!([&sent[0]["method"], &sent[1]["method"]], ["textDocument/didOpen", "textDocument/hover"]);
        lsp.from_server(&json!({ "message": r#"{"id":7,"result":{"contents":"SinOsc"}}"# }));
        assert_eq!(next(&client), json!({ "jsonrpc": "2.0", "id": 7, "result": { "contents": "SinOsc" } }));
        assert!(lsp.lock().pending.is_empty());
        lsp.from_server(&json!({ "message": r#"{"id":"sclang-server-request-0","method":"workspace/configuration","params":{}}"# }));
        assert_eq!(next(&client)["method"], "workspace/configuration");
    }

    #[test]
    fn a_request_without_response_fails_after_the_timeout() {
        let (_, lsp, client) = session(FakeBridge::default(), Duration::from_millis(50));
        lsp.send(request(3, "textDocument/selectionRange"));
        let answer = next(&client);
        assert_eq!(answer["id"], 3);
        assert_eq!(answer["error"]["code"], REQUEST_FAILED);
        assert!(lsp.lock().pending.is_empty());
    }

    #[test]
    fn a_request_that_cannot_leave_fails_at_once() {
        let (_, lsp, client) = session(FakeBridge { disconnected: true, ..FakeBridge::default() }, REQUEST_TIMEOUT);
        lsp.send(request(4, "textDocument/hover"));
        let answer = next(&client);
        assert_eq!((answer["id"].clone(), answer["error"]["code"].clone()), (json!(4), json!(REQUEST_FAILED)));
    }

    #[test]
    fn a_string_id_of_digits_matches_the_number_the_quark_sends_back() {
        assert_eq!(key(&json!("12")), key(&json!(12)));
    }
}
