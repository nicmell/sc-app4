//! The tests that run the real sclang: `npm run test:bridge`. Each test starts its own sclang
//! and writes the messages it exchanged to target/protocol-check/<test>.ts, which
//! `npm run test:bridge` type-checks against src/bridge/protocol.ts.

mod ipc;
mod lang;
mod lsp;
mod objects;
mod process;

use std::path::Path;
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::config::DEFAULT_SCLANG;
use crate::hub::{Hub, SclangEvent, Status};
use crate::rpc::{self, RpcError};
use crate::sclang::Sclang;

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/sclang");
const CHECK_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/target/protocol-check");
const TIMEOUT: Duration = Duration::from_secs(10);

/// How a recorded request relates to its type in protocol.ts.
#[derive(Clone, Copy)]
enum Check {
    Valid,
    Invalid,
}

struct Bridge {
    name: &'static str,
    hub: Arc<Hub>,
    sclang: Arc<Sclang>,
    events: Mutex<Receiver<SclangEvent>>,
    post: Mutex<String>,
    ready: Value,
    lines: Mutex<Vec<String>>,
}

impl Bridge {
    /// Starts sclang with the classes of the tests, and waits for the bridge.
    fn start(name: &'static str) -> Self {
        Self::launch(name, None).wait_ready()
    }

    /// Starts sclang with the classes of the tests and, if given, the language configuration
    /// `yaml`, for `-l`.
    fn launch(name: &'static str, yaml: Option<&str>) -> Self {
        let config = yaml.map(|yaml| {
            let path = format!("{}/target/{name}.yaml", env!("CARGO_MANIFEST_DIR"));
            std::fs::write(&path, yaml).unwrap();
            path
        });
        let path = std::env::var("SCLANG").unwrap_or_else(|_| DEFAULT_SCLANG.to_owned());
        let hub = Arc::new(Hub::default());
        let (sink, events) = mpsc::channel();
        hub.attach(Box::new(move |event| {
            let _ = sink.send(event);
        }));
        let fixtures = [Path::new(FIXTURES)];
        let sclang = Sclang::start(Path::new(&path), &fixtures, config.as_deref().map(Path::new), hub.clone());
        Self {
            name,
            hub,
            sclang: Arc::new(sclang.expect("start sclang")),
            events: Mutex::new(events),
            post: Mutex::new(String::new()),
            ready: Value::Null,
            lines: Mutex::new(Vec::new()),
        }
    }

    /// Waits for the `ready` notification of the bridge, and keeps its params.
    fn wait_ready(mut self) -> Self {
        self.ready = self.notification("ready", Duration::from_secs(60));
        self
    }

    fn record(&self, line: String) {
        self.lines.lock().unwrap().push(line);
    }

    fn next_event(&self, deadline: Instant) -> Option<SclangEvent> {
        let timeout = deadline.saturating_duration_since(Instant::now());
        let event = self.events.lock().unwrap().recv_timeout(timeout).ok()?;
        match &event {
            SclangEvent::Post { text } => self.post.lock().unwrap().push_str(text),
            SclangEvent::Notification { method, params } => {
                let message = json!({ "jsonrpc": "2.0", "method": method, "params": params });
                self.record(format!("{message} satisfies Notification"));
            }
            SclangEvent::Status { .. } => {}
        }
        Some(event)
    }

    /// Waits for the notification `method` and returns its params.
    fn notification(&self, method: &str, timeout: Duration) -> Value {
        let deadline = Instant::now() + timeout;
        loop {
            match self.next_event(deadline) {
                Some(SclangEvent::Notification { method: m, params }) if m == method => return params,
                Some(SclangEvent::Status { status: Status::Failed { message } }) => panic!("sclang failed: {message}"),
                Some(_) => {}
                None => panic!("no {method} notification within {timeout:?}"),
            }
        }
    }

    fn no_notification(&self, method: &str, timeout: Duration) {
        let deadline = Instant::now() + timeout;
        while let Some(event) = self.next_event(deadline) {
            if let SclangEvent::Notification { method: m, params } = event {
                assert_ne!(m, method, "unexpected {method}: {params}");
            }
        }
    }

    fn status(&self, wanted: impl Fn(&Status) -> bool, timeout: Duration) -> Status {
        let deadline = Instant::now() + timeout;
        loop {
            match self.next_event(deadline) {
                Some(SclangEvent::Status { status }) if wanted(&status) => return status,
                Some(_) => {}
                None => panic!("status not reached within {timeout:?}"),
            }
        }
    }

    fn post_containing(&self, text: &str, timeout: Duration) {
        let deadline = Instant::now() + timeout;
        while !self.post.lock().unwrap().contains(text) {
            if self.next_event(deadline).is_none() {
                panic!("the post never showed {text:?}:\n{}", self.post.lock().unwrap());
            }
        }
    }

    /// Calls `method` with `params` (null for none), whose request protocol.ts must accept.
    fn call(&self, method: &str, params: Value) -> Result<Value, RpcError> {
        self.call_checked(method, params, TIMEOUT, Check::Valid)
    }

    fn call_checked(&self, method: &str, params: Value, timeout: Duration, check: Check) -> Result<Value, RpcError> {
        let params = (!params.is_null()).then_some(params);
        let reply = self.sclang.rpc(method, params.clone(), timeout);
        let mut request = json!({ "jsonrpc": "2.0", "id": "1", "method": method });
        if let Some(params) = params {
            request["params"] = params;
        }
        let response = match &reply {
            Err(error) if error.code <= rpc::NOT_CONNECTED && error.code >= rpc::DISCONNECTED => {
                self.record(format!("{} satisfies RpcFailure", json!(error)));
                return reply;
            }
            Ok(result) => json!({ "jsonrpc": "2.0", "id": "1", "result": result }),
            Err(error) => json!({ "jsonrpc": "2.0", "id": "1", "error": error }),
        };
        let exchange = format!("{{ request: {request}, response: {response} }} satisfies Exchange<{}>", json!(method));
        self.record(match check {
            Check::Valid => exchange,
            Check::Invalid => format!("// @ts-expect-error: protocol.ts rejects these params\n  {exchange}"),
        });
        reply
    }

    /// Calls a method that protocol.ts does not know, and records only the response.
    fn call_unknown(&self, method: &str) -> RpcError {
        let error = self.sclang.rpc(method, None, TIMEOUT).expect_err(method);
        let response = json!({ "jsonrpc": "2.0", "id": "1", "error": error });
        self.record(format!("{response} satisfies Failure"));
        error
    }

    fn ok(&self, method: &str, params: Value) -> Value {
        self.call(method, params.clone())
            .unwrap_or_else(|e| panic!("{method} {params} failed: {e:?}"))
    }

    fn err(&self, method: &str, params: Value) -> RpcError {
        self.call(method, params.clone())
            .expect_err(&format!("{method} {params} should fail"))
    }

    fn err_invalid(&self, method: &str, params: Value) -> RpcError {
        self.call_checked(method, params.clone(), TIMEOUT, Check::Invalid)
            .expect_err(&format!("{method} {params} should fail"))
    }

    /// The `ref` of the result of `code`.
    fn eval(&self, code: &str) -> Value {
        self.ok("eval", json!({ "code": code }))["ref"].clone()
    }

    fn raw(&self, token: &str, json: &str, timeout: Duration) -> Option<Value> {
        let response = self.sclang.rpc_client().send_raw(token, json, timeout)?;
        self.record(format!("{response} satisfies Failure"));
        Some(response)
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        let lines = self.lines.lock().unwrap().join(",\n  ");
        let source = format!(
            "// Generated by the bridge test {}: the messages it exchanged with sclang.\n\
             import type {{ AllMethods, AnyMethodName, Failure, Notification, Request, Success }} from \"../../../src/bridge/protocol\";\n\
             import type {{ RpcFailure }} from \"../../../src/bridge/client\";\n\
             import type * as Lsp from \"vscode-languageserver-protocol\";\n\n\
             type Exchange<M extends AnyMethodName> = {{\n  \
               request: Extract<Request, {{ method: M }}>;\n  \
               response: Success<AllMethods[M][\"result\"]> | Failure;\n\
             }};\n\n\
             type LspResponse<R> = {{ jsonrpc?: \"2.0\"; id: number | string; result: R }};\n\n\
             export const messages = [\n  {lines},\n];\n",
            self.name
        );
        std::fs::create_dir_all(CHECK_DIR).unwrap();
        std::fs::write(format!("{CHECK_DIR}/{}.ts", self.name), source).unwrap();
        self.sclang.shutdown(Duration::from_secs(2));
    }
}

fn handle(reference: &Value) -> Value {
    assert!(reference["handle"].is_u64(), "no handle in {reference}");
    reference["handle"].clone()
}
