//! Every method of the bridge against the real sclang: `npm run test:bridge`. Each test starts its
//! own sclang and writes the messages it exchanged to target/protocol-check/<test>.ts, which
//! `npm run test:bridge` type-checks against src/protocol.ts.

use std::path::Path;
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::config::DEFAULT_SCLANG;
use crate::hub::{Hub, SclangEvent, Status};
use crate::lsp::Lsp;
use crate::rpc::{self, RpcError};
use crate::sclang::{QUARK_MISSING, Sclang};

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
    sclang: Sclang,
    events: Mutex<Receiver<SclangEvent>>,
    post: Mutex<String>,
    ready: Value,
    lines: Mutex<Vec<String>>,
}

impl Bridge {
    fn start(name: &'static str) -> Self {
        Self::launch(name, None)
    }

    /// Starts sclang with the language configuration file `config`, if given, for `-l`.
    fn launch(name: &'static str, config: Option<&Path>) -> Self {
        let path = std::env::var("SCLANG").unwrap_or_else(|_| DEFAULT_SCLANG.to_owned());
        let hub = Arc::new(Hub::default());
        let (sink, events) = mpsc::channel();
        hub.attach(Box::new(move |event| {
            let _ = sink.send(event);
        }));
        let sclang = Sclang::start(Path::new(&path), &[Path::new(FIXTURES)], config, hub).expect("start sclang");
        let mut bridge = Self {
            name,
            sclang,
            events: Mutex::new(events),
            post: Mutex::new(String::new()),
            ready: Value::Null,
            lines: Mutex::new(Vec::new()),
        };
        bridge.ready = bridge.notification("ready", Duration::from_secs(60));
        bridge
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

    /// Sends one LSP message to the language server with lsp.message.
    fn lsp_send(&self, message: Value) {
        self.ok("lsp.message", json!({ "message": message.to_string() }));
    }

    /// Sends an LSP request and returns the response with its id. With `result_type`, the
    /// recorded response must satisfy that type of vscode-languageserver-protocol.
    fn lsp_request(&self, id: u64, method: &str, params: Value, result_type: Option<&str>) -> Value {
        self.lsp_send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let params = self.notification("lsp", deadline.saturating_duration_since(Instant::now()));
            let message: Value = serde_json::from_str(params["message"].as_str().expect("message text")).expect("message JSON");
            if message["id"] == json!(id) && message.get("method").is_none() {
                if let Some(result_type) = result_type {
                    self.record(format!("{message} satisfies LspResponse<{result_type}>"));
                }
                return message;
            }
        }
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
             import type {{ AllMethods, AnyMethodName, Failure, Notification, Request, Success }} from \"../../../src/protocol\";\n\
             import type {{ RpcFailure }} from \"../../../src/sclang\";\n\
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

#[test]
#[ignore]
fn hello_describes_the_bridge() {
    let b = Bridge::start("hello_describes_the_bridge");
    let hello = b.ok("hello", Value::Null);
    assert_eq!(hello, b.ready);
    assert_eq!(hello["protocol"], 3);
    assert_eq!(hello["ide"], "tauri");
    assert_eq!(hello["transport"], "tcp");
    assert_eq!(hello["pid"], b.sclang.pid());
    assert!(hello["version"].as_str().is_some_and(|v| !v.is_empty()));
    let port = hello["langPort"].as_u64().unwrap();
    assert!((u64::from(b.sclang.udp_port())..u64::from(b.sclang.udp_port()) + 10).contains(&port));
    let methods = [
        "apis", "classInfo", "classes", "eval", "hello", "history", "inspect", "methods", "perform", "pin",
        "release", "roots", "subscribe", "unpin", "unsubscribe", "watchEnvironment",
    ];
    assert_eq!(hello["methods"], json!(methods));
    assert_eq!(hello["apis"], json!(["document.setCurrent", "lsp.available", "lsp.message", "lsp.start"]));
}

#[test]
#[ignore]
fn a_missing_quark_fails_with_the_install_command() {
    let config = concat!(env!("CARGO_MANIFEST_DIR"), "/target/sclang-without-quarks.yaml");
    std::fs::write(config, "includePaths: []\nexcludePaths: []\npostInlineWarnings: false\n").unwrap();
    let path = std::env::var("SCLANG").unwrap_or_else(|_| DEFAULT_SCLANG.to_owned());
    let hub = Arc::new(Hub::default());
    let (sink, events) = mpsc::channel();
    hub.attach(Box::new(move |event| {
        let _ = sink.send(event);
    }));
    let sclang = Sclang::start(Path::new(&path), &[], Some(Path::new(config)), hub).expect("start sclang");
    let deadline = Instant::now() + Duration::from_secs(60);
    let status = loop {
        let timeout = deadline.saturating_duration_since(Instant::now());
        match events.recv_timeout(timeout).expect("a final status within 60 s") {
            SclangEvent::Status { status } if status.is_final() => break status,
            SclangEvent::Notification { method, .. } => assert_ne!(method, "ready", "the bridge started without the quark"),
            _ => {}
        }
    };
    assert_eq!(status, Status::Failed { message: QUARK_MISSING.into() });
    sclang.shutdown(Duration::from_secs(2));
}

#[test]
#[ignore]
fn methods_and_apis_repeat_hello() {
    let b = Bridge::start("methods_and_apis_repeat_hello");
    assert_eq!(b.ok("methods", Value::Null), b.ready["methods"]);
    assert_eq!(b.ok("apis", Value::Null), json!(["document.setCurrent", "lsp.available", "lsp.message", "lsp.start"]));
}

#[test]
#[ignore]
fn history_lists_the_newest_lines_first() {
    let b = Bridge::start("history_lists_the_newest_lines_first");
    let logs = "(Platform.userAppSupportDir +/+ \"HistoryLogs/*\").pathMatch.size";
    let files = b.eval(logs)["value"].clone();
    // History.start and keepsLog would write a log file into the user's HistoryLogs folder.
    b.eval("History.keepsLog = false; History.clear; History.enter(\"1 + 1\"); History.enter(\"2 + 2\", \\you); nil");
    let history = b.ok("history", Value::Null);
    assert_eq!(history["started"], false);
    let lines: Vec<_> = history["lines"].as_array().unwrap().iter().map(|l| (l["code"].clone(), l["who"].clone())).collect();
    assert_eq!(lines, [(json!("2 + 2"), json!("you")), (json!("1 + 1"), json!("me"))]);
    assert!(history["lines"][0]["time"].is_number());
    let latest = b.ok("history", json!({ "limit": 1 }));
    assert_eq!(latest["lines"].as_array().unwrap().len(), 1);
    assert_eq!(b.eval(logs)["value"], files);
}

#[test]
#[ignore]
fn eval_returns_the_result_and_the_changed_variables() {
    let b = Bridge::start("eval_returns_the_result_and_the_changed_variables");
    let result = b.ok("eval", json!({ "code": "1 + 2" }));
    assert_eq!(result, json!({ "ref": { "class": "Integer", "string": "3", "value": 3, "expandable": false }, "changed": [] }));
    let list = b.eval("[1, 2]");
    assert_eq!((list["class"].clone(), list["size"].clone()), (json!("Array"), json!(2)));
    handle(&list);

    let created = b.ok("eval", json!({ "code": "~a = 1; ~b = List[]" }))["changed"].clone();
    assert_eq!(created[0]["key"], "a");
    assert_eq!(created[0]["ref"]["value"], 1);
    assert_eq!(created[1]["key"], "b");
    let replaced = b.ok("eval", json!({ "code": "~a = 2; ~b = nil" }))["changed"].clone();
    assert_eq!(replaced[0]["ref"]["value"], 2);
    assert_eq!(replaced[1], json!({ "key": "b", "ref": null }));
    let in_place = b.ok("eval", json!({ "code": "~c = List[]; nil" }));
    assert_eq!(in_place["changed"].as_array().unwrap().len(), 1);
    assert_eq!(b.ok("eval", json!({ "code": "~c.add(1); nil" }))["changed"], json!([]));
}

#[test]
#[ignore]
fn eval_posts_only_on_request() {
    let b = Bridge::start("eval_posts_only_on_request");
    b.ok("eval", json!({ "code": "12345 + 1" }));
    b.ok("eval", json!({ "code": "99999 + 1", "post": true }));
    b.post_containing("-> 100000", TIMEOUT);
    assert!(!b.post.lock().unwrap().contains("-> 12346"));
}

#[test]
#[ignore]
fn eval_sets_the_path_and_the_document() {
    let b = Bridge::start("eval_sets_the_path_and_the_document");
    let path = b.ok("eval", json!({ "code": "thisProcess.nowExecutingPath", "path": "/tmp/song.scd" }));
    assert_eq!(path["ref"]["value"], "/tmp/song.scd");
    assert_eq!(b.eval("thisProcess.nowExecutingPath")["value"], Value::Null);

    let set = b.ok("eval", json!({ "code": "~local = 5", "document": "doc1" }));
    assert_eq!(set["changed"][0]["key"], "local");
    assert_eq!(b.ok("eval", json!({ "code": "~local", "document": "doc1" }))["ref"]["value"], 5);
    assert_eq!(b.eval("~local")["value"], Value::Null);
}

#[test]
#[ignore]
fn eval_applies_the_preprocessor_and_keeps_utf8() {
    let b = Bridge::start("eval_applies_the_preprocessor_and_keeps_utf8");
    b.eval("thisProcess.interpreter.preProcessor = { |code| code.replace(\"ONE\", \"1\") }; nil");
    assert_eq!(b.eval("ONE + ONE")["value"], 2);
    b.eval("thisProcess.interpreter.preProcessor = nil");
    let text = b.eval("\"città è\"");
    assert_eq!((text["value"].clone(), text["string"].clone()), (json!("città è"), json!("città è")));
}

#[test]
#[ignore]
fn eval_reports_errors() {
    let b = Bridge::start("eval_reports_errors");
    let syntax = b.err("eval", json!({ "code": "1 +" }));
    assert_eq!(syntax.code, -32001);
    b.post_containing("syntax error", Duration::from_secs(3));
    let runtime = b.err("eval", json!({ "code": "nil.foo" }));
    assert_eq!(runtime.code, -32000);
    assert_eq!(runtime.data, Some(json!({ "class": "DoesNotUnderstandError" })));
    assert!(runtime.message.contains("foo"), "{}", runtime.message);
    assert_eq!(b.err_invalid("eval", json!({})).code, -32602);
}

#[test]
#[ignore]
fn inspect_lists_children_by_kind() {
    let b = Bridge::start("inspect_lists_children_by_kind");
    b.eval("~arr = (1..10); ~dict = (b: 2, a: 1, c: 3); ~set = Set[1, 2]; ~point = Point(1, 2); nil");
    let page = b.ok("inspect", json!({ "target": { "env": "arr" }, "offset": 2, "limit": 3 }));
    assert_eq!((page["total"].clone(), page["offset"].clone(), page["size"].clone()), (json!(10), json!(2), json!(10)));
    let keys: Vec<_> = page["children"].as_array().unwrap().iter().map(|c| (c["key"].clone(), c["ref"]["value"].clone())).collect();
    assert_eq!(keys, [(json!(2), json!(3)), (json!(3), json!(4)), (json!(4), json!(5))]);

    let dict = b.ok("inspect", json!({ "target": { "env": "dict" } }));
    let keys: Vec<_> = dict["children"].as_array().unwrap().iter().map(|c| c["key"].clone()).collect();
    assert_eq!(keys, ["a", "b", "c"]);

    let set = b.ok("inspect", json!({ "target": { "env": "set" } }));
    let mut values: Vec<_> = set["children"].as_array().unwrap().iter().map(|c| c["ref"]["value"].as_i64().unwrap()).collect();
    values.sort();
    assert_eq!((set["total"].clone(), values), (json!(2), vec![1, 2]));

    let point = b.ok("inspect", json!({ "target": { "env": "point" } }));
    let fields: Vec<_> = point["children"].as_array().unwrap().iter().map(|c| (c["key"].clone(), c["ref"]["value"].clone())).collect();
    assert_eq!(fields, [(json!("x"), json!(1)), (json!("y"), json!(2))]);

    b.eval("~r = EnvironmentRedirect(Environment[\\k -> 1]); nil");
    let redirect = b.ok("inspect", json!({ "target": { "env": "r" } }));
    assert_eq!(redirect["children"], json!([{ "key": "k", "ref": { "class": "Integer", "string": "1", "value": 1, "expandable": false } }]));
}

#[test]
#[ignore]
fn inspect_adds_extra_data_and_survives_broken_objects() {
    let b = Bridge::start("inspect_adds_extra_data_and_survives_broken_objects");
    b.eval("~f = { |a, b| a + b }; ~def = SynthDef(\\test, { |freq = 440| Out.ar(0, SinOsc.ar(freq)) }); ~broken = BrokenPrint.new; nil");
    let function = b.ok("inspect", json!({ "target": { "env": "f" } }));
    assert_eq!(function["extra"], json!({ "source": "{ |a, b| a + b }", "args": ["a", "b"] }));
    let def = b.ok("inspect", json!({ "target": { "env": "def" } }));
    let control = &def["extra"]["controls"][0];
    assert_eq!((control["name"].clone(), control["default"].as_f64()), (json!("freq"), Some(440.0)));

    b.eval("TauriIPC.addDescriber(\\Point, { |p| Error(\"no describer\").throw }); ~point = Point(1, 2); nil");
    let point = b.ok("inspect", json!({ "target": { "env": "point" } }));
    assert!(point["extra"]["describerError"].as_str().unwrap().contains("no describer"), "{point}");

    let broken = b.ok("inspect", json!({ "target": { "env": "broken" } }));
    assert_eq!(broken["string"], "a BrokenPrint");
    assert!(broken["error"].as_str().unwrap().contains("broken printOn"), "{broken}");
}

#[test]
#[ignore]
fn inspect_returns_large_pages_and_errors() {
    let b = Bridge::start("inspect_returns_large_pages_and_errors");
    b.eval("~big = (1..3000); nil");
    let big = b.ok("inspect", json!({ "target": { "env": "big" }, "limit": 3000 }));
    let children = big["children"].as_array().unwrap();
    assert_eq!((children.len(), children[2999]["ref"]["value"].clone()), (3000, json!(3000)));
    assert!(big.to_string().len() > 200_000);

    assert_eq!(b.err("inspect", json!({ "target": { "handle": 99999 } })).code, -32002);
    assert_eq!(b.err("inspect", json!({ "target": { "env": "missing" } })).code, -32002);
    assert_eq!(b.err_invalid("inspect", json!({ "target": "x" })).code, -32602);
    assert_eq!(b.err_invalid("inspect", json!({ "target": {} })).code, -32602);
}

#[test]
#[ignore]
fn perform_reaches_every_target_kind() {
    let b = Bridge::start("perform_reaches_every_target_kind");
    b.eval("~notes = List[60, 62]; x = Set[1, 2]; ~chord = [60, 64, 67]; nil");
    let notes = b.ok("perform", json!({ "target": { "env": "notes" }, "selector": "add", "args": [{ "int": 64 }] }));
    assert_eq!(notes["string"], "List[60, 62, 64]");
    let same = b.ok("perform", json!({ "target": { "env": "notes" }, "selector": "value" }));
    assert_eq!(handle(&same), handle(&notes));
    let size = b.ok("perform", json!({ "target": { "handle": handle(&notes) }, "selector": "size" }));
    assert_eq!(size["value"], 3);
    let has = b.ok("perform", json!({ "target": { "interp": "x" }, "selector": "includes", "args": [{ "int": 2 }] }));
    assert_eq!(has["value"], true);

    b.ok("eval", json!({ "code": "~local = [1]", "document": "doc1" }));
    let local = b.ok("perform", json!({ "target": { "env": "local", "document": "doc1" }, "selector": "size" }));
    assert_eq!(local["value"], 1);

    b.ok("pin", json!({ "target": { "env": "chord" }, "name": "c" }));
    let up = b.ok("perform", json!({ "target": { "pin": "c" }, "selector": "+", "args": [{ "int": 12 }] }));
    assert_eq!(up["string"], "[72, 76, 79]");

    let kwargs = json!({ "size": { "int": 3 }, "start": { "int": 10 }, "step": { "int": 5 } });
    let series = b.ok("perform", json!({ "target": { "class": "Array" }, "selector": "series", "kwargs": kwargs }));
    assert_eq!(series["string"], "[10, 15, 20]");
}

#[test]
#[ignore]
fn perform_decodes_every_value_tag() {
    let b = Bridge::start("perform_decodes_every_value_tag");
    b.eval("~echo = { |...args| args }; ~notes = List[1]; nil");
    let args = json!([
        { "nil": true }, { "bool": true }, { "int": 3 }, { "float": 2.5 }, { "str": "x" }, { "sym": "s" },
        { "array": [{ "int": 1 }, { "str": "y" }] }, { "ref": { "env": "notes" } },
    ]);
    let echoed = b.ok("perform", json!({ "target": { "env": "echo" }, "selector": "value", "args": args }));
    let detail = b.ok("inspect", json!({ "target": { "handle": handle(&echoed) } }));
    let classes: Vec<_> = detail["children"].as_array().unwrap().iter().map(|c| c["ref"]["class"].clone()).collect();
    assert_eq!(classes, ["Nil", "True", "Integer", "Float", "String", "Symbol", "Array", "List"]);
    let values: Vec<_> = detail["children"].as_array().unwrap().iter().take(6).map(|c| c["ref"]["value"].clone()).collect();
    assert_eq!(values, [json!(null), json!(true), json!(3), json!(2.5), json!("x"), json!("s")]);
    assert_eq!(detail["children"][6]["ref"]["string"], "[1, y]");
}

#[test]
#[ignore]
fn perform_reports_errors() {
    let b = Bridge::start("perform_reports_errors");
    b.eval("~notes = List[1]; nil");
    let unknown = b.err("perform", json!({ "target": { "env": "notes" }, "selector": "nope" }));
    assert_eq!((unknown.code, unknown.data), (-32000, Some(json!({ "class": "DoesNotUnderstandError" }))));
    assert_eq!(b.err("perform", json!({ "target": { "env": "missing" }, "selector": "size" })).code, -32002);
    let two_tags = json!({ "target": { "env": "notes" }, "selector": "add", "args": [{ "int": 1, "str": "x" }] });
    assert_eq!(b.err_invalid("perform", two_tags).code, -32602);
    let bad_tag = json!({ "target": { "env": "notes" }, "selector": "add", "args": [{ "foo": 1 }] });
    assert_eq!(b.err_invalid("perform", bad_tag).code, -32602);
    let bad_letter = json!({ "target": { "interp": "xy" }, "selector": "size" });
    assert_eq!(b.err_invalid("perform", bad_letter).code, -32002);
    assert_eq!(b.err_invalid("perform", json!({ "target": { "env": "notes" } })).code, -32602);
    let unset = b.ok("perform", json!({ "target": { "interp": "q" }, "selector": "isNil" }));
    assert_eq!(unset["value"], true);
}

#[test]
#[ignore]
fn release_frees_handles() {
    let b = Bridge::start("release_frees_handles");
    let first = handle(&b.eval("[1]"));
    let second = handle(&b.eval("[2]"));
    let released = b.ok("release", json!({ "handles": [first] }));
    assert_eq!(released["released"], 1);
    assert_eq!(b.err("inspect", json!({ "target": { "handle": first } })).code, -32002);
    let live = released["live"].as_u64().unwrap();
    assert!(live >= 1);
    assert_eq!(b.ok("release", json!({ "all": true })), json!({ "released": live, "live": 0 }));
    assert_eq!(b.err("inspect", json!({ "target": { "handle": second } })).code, -32002);

    b.eval("~keep = [3]; nil");
    let old = handle(&b.eval("~keep"));
    b.ok("release", json!({ "handles": [old] }));
    assert_ne!(handle(&b.eval("~keep")), old);
    assert_eq!(b.err_invalid("release", json!({})).code, -32602);
}

#[test]
#[ignore]
fn roots_list_the_starting_points() {
    let b = Bridge::start("roots_list_the_starting_points");
    let roots = b.ok("roots", Value::Null);
    let names: Vec<_> = roots.as_array().unwrap().iter().map(|r| r["name"].clone()).collect();
    let expected = [
        "currentEnvironment", "topEnvironment", "interpreter", "pins", "documents", "Ndef", "Pdef", "Tdef", "Pdefn",
        "Fdef",
    ];
    assert_eq!(names, expected);
    for root in roots.as_array().unwrap() {
        handle(&root["ref"]);
    }
}

#[test]
#[ignore]
fn pin_keeps_the_object_and_unpin_drops_it() {
    let b = Bridge::start("pin_keeps_the_object_and_unpin_drops_it");
    b.eval("~notes = List[1]; nil");
    assert_eq!(b.ok("pin", json!({ "target": { "env": "notes" }, "name": "n" })), json!({ "name": "n" }));
    b.eval("~notes = List[2]; nil");
    let first = b.ok("perform", json!({ "target": { "pin": "n" }, "selector": "first" }));
    assert_eq!(first["value"], 1);
    assert_eq!(b.ok("unpin", json!({ "name": "n" })), json!({ "removed": true }));
    assert_eq!(b.ok("unpin", json!({ "name": "n" })), json!({ "removed": false }));
    assert_eq!(b.err("perform", json!({ "target": { "pin": "n" }, "selector": "first" })).code, -32002);
}

#[test]
#[ignore]
fn subscribe_notifies_changes_until_unsubscribe() {
    let b = Bridge::start("subscribe_notifies_changes_until_unsubscribe");
    b.eval("~v = 1; nil");
    let subscribed = b.ok("subscribe", json!({ "target": { "env": "v" }, "interval": 0.05 }));
    assert_eq!(subscribed["ref"]["value"], 1);
    let id = subscribed["subscription"].clone();
    b.eval("~v = 2; nil");
    let changed = b.notification("changed", Duration::from_secs(3));
    assert_eq!((changed["subscription"].clone(), changed["ref"]["value"].clone()), (id.clone(), json!(2)));
    b.eval("~v = List[]; nil");
    assert_eq!(b.notification("changed", Duration::from_secs(3))["ref"]["class"], "List");

    assert_eq!(b.ok("unsubscribe", json!({ "subscription": id })), json!({ "removed": true }));
    b.eval("~v = 3; nil");
    b.no_notification("changed", Duration::from_millis(500));
    assert_eq!(b.ok("unsubscribe", json!({ "subscription": "nope" })), json!({ "removed": false }));
}

#[test]
#[ignore]
fn watch_environment_pushes_assignments() {
    let b = Bridge::start("watch_environment_pushes_assignments");
    assert_eq!(b.ok("watchEnvironment", json!({ "enabled": true })), json!({ "enabled": true }));
    b.eval("~w = 42; nil");
    let changed = b.notification("envChanged", Duration::from_secs(3));
    assert_eq!((changed["key"].clone(), changed["ref"]["value"].clone()), (json!("w"), json!(42)));
    b.eval("~w = nil; nil");
    assert_eq!(b.notification("envChanged", Duration::from_secs(3)), json!({ "key": "w", "ref": null }));

    assert_eq!(b.ok("watchEnvironment", json!({ "enabled": false })), json!({ "enabled": false }));
    b.eval("~w = 1; nil");
    b.no_notification("envChanged", Duration::from_millis(500));
    assert_eq!(b.eval("currentEnvironment === topEnvironment")["value"], true);
}

#[test]
#[ignore]
fn classes_and_class_info_describe_the_library() {
    let b = Bridge::start("classes_and_class_info_describe_the_library");
    let classes = b.ok("classes", Value::Null);
    let names: Vec<_> = classes.as_array().unwrap().iter().filter_map(Value::as_str).collect();
    for name in ["Object", "TauriIPC", "BrokenPrint"] {
        assert!(names.contains(&name), "{name} missing");
    }
    assert!(!names.iter().any(|n| n.starts_with("Meta_")));

    let info = b.ok("classInfo", json!({ "name": "SinOsc" }));
    assert_eq!(info["name"], "SinOsc");
    assert!(info["superclass"].is_string());
    assert!(info["file"].as_str().unwrap().ends_with("Osc.sc"), "{}", info["file"]);
    let ar = info["classMethods"].as_array().unwrap().iter().find(|m| m["name"] == "ar").expect("ar");
    assert_eq!(ar["args"][0], json!({ "name": "freq", "default": "440.0" }));
    let unknown = b.err("classInfo", json!({ "name": "Nope" }));
    assert_eq!((unknown.code, unknown.message.as_str()), (-32602, "unknown class"));
}

#[test]
#[ignore]
fn protocol_errors_and_the_token() {
    let b = Bridge::start("protocol_errors_and_the_token");
    let token = b.sclang.rpc_client().token().to_owned();
    let parse = b.raw(&token, "{not json", TIMEOUT).expect("a response to bad JSON");
    assert_eq!((parse["id"].clone(), parse["error"]["code"].clone()), (Value::Null, json!(-32700)));
    let invalid = b.raw(&token, r#"{"jsonrpc":"2.0","id":null}"#, TIMEOUT).expect("a response without method");
    assert_eq!(invalid["error"]["code"], -32600);
    let missing = b.call_unknown("nope");
    assert_eq!((missing.code, missing.message.as_str()), (-32601, "method not found: nope"));
    assert_eq!(b.call_unknown("api.thing").code, -32601);

    let stranger = r#"{"jsonrpc":"2.0","id":null,"method":"hello"}"#;
    assert_eq!(b.raw("wrong token", stranger, Duration::from_secs(1)), None);
    b.ok("hello", Value::Null);
}

#[test]
#[ignore]
fn requests_fail_cleanly_around_disconnections() {
    let b = Bridge::start("requests_fail_cleanly_around_disconnections");
    // The busy stdin command leaves the request unread in the socket, then closes the connection.
    b.sclang
        .eval("var t = Main.elapsedTime; while { Main.elapsedTime - t < 1 } {}; TauriIPC.stop")
        .unwrap();
    thread::sleep(Duration::from_millis(200));
    let lost = b.call_checked("hello", Value::Null, TIMEOUT, Check::Valid).unwrap_err();
    assert_eq!(lost.code, rpc::DISCONNECTED);
    assert_eq!(b.call("hello", Value::Null).unwrap_err().code, rpc::NOT_CONNECTED);

    b.sclang.eval("TauriIPC.autoStart").unwrap();
    b.notification("ready", TIMEOUT);
    let kept = handle(&b.eval("[1]"));
    b.sclang.eval("thisProcess.recompile").unwrap();
    b.status(|s| *s == Status::Starting, TIMEOUT);
    b.notification("ready", Duration::from_secs(60));
    b.ok("hello", Value::Null);
    assert_eq!(b.err("inspect", json!({ "target": { "handle": kept } })).code, -32002);
}

#[test]
#[ignore]
fn concurrent_requests_and_timeouts() {
    let b = Bridge::start("concurrent_requests_and_timeouts");
    thread::scope(|scope| {
        let calls: Vec<_> = (0..10).map(|i| (i, scope.spawn({ let b = &b; move || b.eval(&format!("{i} * 2")) }))).collect();
        for (i, call) in calls {
            assert_eq!(call.join().unwrap()["value"], i * 2);
        }
    });
    let slow = json!({ "code": "var t = Main.elapsedTime; while { Main.elapsedTime - t < 2 } {}; 1" });
    let timeout = b.call_checked("eval", slow, Duration::from_millis(500), Check::Valid).unwrap_err();
    assert_eq!(timeout.code, rpc::TIMEOUT);
    assert_eq!(b.ok("hello", Value::Null)["protocol"], 3);
}

fn client_capabilities() -> Value {
    json!({
        "textDocument": {
            "synchronization": { "didSave": true },
            "completion": { "completionItem": { "snippetSupport": true } },
            "hover": { "contentFormat": ["markdown"] },
            "signatureHelp": {}, "definition": {}, "references": {}, "documentSymbol": {}, "foldingRange": {},
            "codeLens": {}, "selectionRange": {}, "formatting": {}, "onTypeFormatting": {}
        },
        "workspace": { "configuration": true }
    })
}

/// Starts the language server, if needed, and opens `text` as the document `uri`.
fn open_document(b: &Bridge, uri: &str, text: &str) {
    b.ok("lsp.start", json!({ "capabilities": client_capabilities() }));
    b.lsp_send(json!({ "jsonrpc": "2.0", "method": "textDocument/didOpen", "params": {
        "textDocument": { "uri": uri, "languageId": "supercollider", "version": 1, "text": text }
    } }));
}

fn position(uri: &str, line: u64, character: u64) -> Value {
    json!({ "textDocument": { "uri": uri }, "position": { "line": line, "character": character } })
}

fn completion_after_dot(uri: &str, line: u64, character: u64) -> Value {
    let mut params = position(uri, line, character);
    params["context"] = json!({ "triggerKind": 2, "triggerCharacter": "." });
    params
}

fn hover_text(hover: &Value) -> &str {
    hover["result"]["contents"]["value"].as_str().unwrap_or_else(|| panic!("no hover text in {hover}"))
}

#[test]
#[ignore]
fn lsp_starts_once_without_udp_ports() {
    let b = Bridge::start("lsp_starts_once_without_udp_ports");
    assert_eq!(b.ok("lsp.available", Value::Null), json!(true));
    let capabilities = b.ok("lsp.start", json!({ "capabilities": client_capabilities() }));
    for provider in ["hoverProvider", "completionProvider", "signatureHelpProvider", "definitionProvider",
        "documentSymbolProvider", "foldingRangeProvider", "codeLensProvider", "textDocumentSync"] {
        assert!(capabilities.get(provider).is_some(), "no {provider} in {capabilities}");
    }
    for provider in ["selectionRangeProvider", "documentFormattingProvider", "documentOnTypeFormattingProvider"] {
        assert!(capabilities.get(provider).is_none(), "{provider} in {capabilities}");
    }
    assert_eq!(b.ok("lsp.start", json!({ "capabilities": {} })), capabilities);
    assert_eq!(b.eval("TauriTestStartUp.runs")["value"], 1);
    b.sclang.eval("\"lsp started\".postln").unwrap();
    b.post_containing("lsp started", TIMEOUT);
    let post = b.post.lock().unwrap();
    assert!(!post.contains("LSP READY"), "the quark opened its UDP port");
    assert!(!post.contains("ERROR: Qt"), "lsp.start called Qt outside AppClock:\n{post}");
}

#[test]
#[ignore]
fn lsp_answers_through_the_bridge() {
    let b = Bridge::start("lsp_answers_through_the_bridge");
    let uri = "inmemory://model/1.scd";
    open_document(&b, uri, "SinOsc.ar(440);\n(\nvar a = 2;\na + 1\n)\n");
    let hover = b.lsp_request(1, "textDocument/hover", position(uri, 0, 3), Some("Lsp.Hover | null"));
    assert!(hover_text(&hover).contains("SinOsc"), "{hover}");
    let completion = b.lsp_request(2, "textDocument/completion", completion_after_dot(uri, 0, 7), Some("Lsp.CompletionList | null"));
    let items = completion["result"]["items"].as_array().expect("items");
    assert!(items.iter().any(|item| item["label"] == "ar"), "no ar in {} items", items.len());
    assert!(completion.to_string().len() > 6000, "the completion fits one piece: {} bytes", completion.to_string().len());
    // The quark sends signature documentation without value, and ranges with an extra depth in
    // symbols and lenses, so protocol.ts would reject those three responses. It sends symbols
    // only for URIs that end with .scd.
    let signature = b.lsp_request(3, "textDocument/signatureHelp", position(uri, 0, 10), None);
    let label = signature["result"]["signatures"][0]["label"].as_str().expect("label");
    assert!(label.starts_with("Meta_SinOsc:ar("), "{label}");
    let document = json!({ "textDocument": { "uri": uri } });
    let folding = b.lsp_request(4, "textDocument/foldingRange", document.clone(), Some("Lsp.FoldingRange[] | null"));
    assert_eq!(folding["result"][0]["startLine"], 1, "{folding}");
    let symbols = b.lsp_request(5, "textDocument/documentSymbol", document.clone(), None);
    assert!(symbols["result"].as_array().is_some_and(|symbols| !symbols.is_empty()), "{symbols}");
    let lenses = b.lsp_request(6, "textDocument/codeLens", document, None);
    assert_eq!(lenses["result"][0]["command"]["command"], "supercollider.evaluateSelection", "{lenses}");
    let definition = b.lsp_request(7, "textDocument/definition", position(uri, 0, 3), Some("Lsp.Location[] | null"));
    assert!(definition["result"][0]["uri"].as_str().is_some_and(|file| file.ends_with("/Osc.sc")), "{definition}");
}

#[test]
#[ignore]
fn lsp_positions_count_utf16_units() {
    let b = Bridge::start("lsp_positions_count_utf16_units");
    let uri = "inmemory://model/2.scd";
    open_document(&b, uri, "SinOsc.ar(440);\n\"èèèèèèèè\"; SinOsc.ar(440);\n\"😀\"; SinOsc.ar(440);\n");
    for (id, line, character) in [(1, 1, 14), (2, 2, 7)] {
        let hover = b.lsp_request(id, "textDocument/hover", position(uri, line, character), Some("Lsp.Hover | null"));
        assert!(hover_text(&hover).contains("SinOsc"), "line {line}: {hover}");
    }
    let completion = b.lsp_request(3, "textDocument/completion", completion_after_dot(uri, 1, 19), None);
    assert!(completion["result"]["items"].as_array().is_some_and(|items| items.iter().any(|item| item["label"] == "ar")));
    let signature = b.lsp_request(4, "textDocument/signatureHelp", position(uri, 1, 22), None);
    assert!(signature["result"]["signatures"][0]["label"].as_str().is_some_and(|label| label.starts_with("Meta_SinOsc:ar(")));

    let edited = "inmemory://model/3.scd";
    open_document(&b, edited, "\"è\"; x = 1;\n");
    let change = json!({ "range": { "start": { "line": 0, "character": 9 }, "end": { "line": 0, "character": 10 } }, "text": "2" });
    b.lsp_send(json!({ "jsonrpc": "2.0", "method": "textDocument/didChange", "params": {
        "textDocument": { "uri": edited, "version": 2 }, "contentChanges": [change]
    } }));
    // The quark applies didChange later, on AppClock: a response that follows it means it is done.
    b.lsp_request(5, "textDocument/hover", position(edited, 0, 5), None);
    let text = b.eval(&format!("Document.findByQUuid({}).text", json!(edited)));
    assert_eq!(text["value"], "\"è\"; x = 2;\n");

    let large = "inmemory://model/4.scd";
    let text: String = (0..1100).map(|i| format!("x = SinOsc.ar({i}); // {}\n", "pad ".repeat(40))).collect();
    assert!(text.len() > 200_000);
    open_document(&b, large, &text);
    let hover = b.lsp_request(6, "textDocument/hover", position(large, 1099, 6), None);
    assert!(hover_text(&hover).contains("SinOsc"), "{hover}");
}

#[test]
#[ignore]
fn documents_hold_the_current_document_and_its_environment() {
    let b = Bridge::start("documents_hold_the_current_document_and_its_environment");
    let uri = "inmemory://model/5.scd";
    assert_eq!(b.ok("document.setCurrent", json!({ "uri": uri })), json!({ "uri": uri }));
    assert_eq!(b.eval("Document.current.quuid")["value"], uri);
    b.ok("eval", json!({ "code": "~local = 3", "document": uri }));
    assert_eq!(b.eval(&format!("Document.findByQUuid({}).envir[\\local]", json!(uri)))["value"], 3);
    assert_eq!(b.eval("~local")["value"], Value::Null);
}

#[test]
#[ignore]
fn the_lsp_session_runs_over_the_real_bridge() {
    let path = std::env::var("SCLANG").unwrap_or_else(|_| DEFAULT_SCLANG.to_owned());
    let hub = Arc::new(Hub::default());
    let (events, ready) = mpsc::channel();
    hub.attach(Box::new(move |event| {
        if let SclangEvent::Notification { method, .. } = event {
            let _ = events.send(method);
        }
    }));
    let sclang = Arc::new(Sclang::start(Path::new(&path), &[], None, hub.clone()).expect("start sclang"));
    while ready.recv_timeout(Duration::from_secs(60)).expect("ready within 60 s") != "ready" {}
    let lsp = Lsp::new(sclang.clone());
    let session = Arc::downgrade(&lsp);
    hub.set_lsp_handler(Box::new(move |params| {
        if let Some(lsp) = session.upgrade() {
            lsp.from_server(params);
        }
    }));
    let (sink, client) = mpsc::channel();
    lsp.attach(Box::new(move |message| {
        let _ = sink.send(message);
    }));
    let answer = |id: u64| loop {
        let message: Value = client.recv_timeout(TIMEOUT).expect("an answer for the client");
        if message["id"] == json!(id) && message.get("method").is_none() {
            return message;
        }
    };
    let uri = "inmemory://model/1.scd";
    lsp.send(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "capabilities": client_capabilities() } }));
    let capabilities = answer(1)["result"]["capabilities"].clone();
    assert!(capabilities.get("hoverProvider").is_some(), "{capabilities}");
    lsp.send(json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }));
    lsp.send(json!({ "jsonrpc": "2.0", "method": "textDocument/didOpen", "params": {
        "textDocument": { "uri": uri, "languageId": "supercollider", "version": 1, "text": "SinOsc.ar(440);\n" }
    } }));
    lsp.send(json!({ "jsonrpc": "2.0", "id": 2, "method": "textDocument/hover", "params": position(uri, 0, 3) }));
    let hover = answer(2);
    assert_eq!(hover["jsonrpc"], "2.0");
    assert!(hover_text(&hover).contains("SinOsc"), "{hover}");
    lsp.send(json!({ "jsonrpc": "2.0", "id": 3, "method": "shutdown" }));
    assert_eq!(answer(3)["result"], Value::Null);
    lsp.send(json!({ "jsonrpc": "2.0", "method": "exit" }));
    lsp.send(json!({ "jsonrpc": "2.0", "id": 4, "method": "initialize", "params": { "capabilities": {} } }));
    assert_eq!(answer(4)["result"]["capabilities"], capabilities);
    assert_eq!(sclang.rpc("hello", None, TIMEOUT).expect("sclang still answers")["protocol"], 3);
    sclang.shutdown(Duration::from_secs(2));
}

#[test]
#[ignore]
fn the_quark_works_without_the_language_server() {
    let quark = std::fs::canonicalize(concat!(env!("CARGO_MANIFEST_DIR"), "/../quarks/TauriIPC")).unwrap();
    let config = concat!(env!("CARGO_MANIFEST_DIR"), "/target/sclang-without-language-server.yaml");
    let yaml = format!("includePaths:\n  - {}\nexcludePaths: []\npostInlineWarnings: false\n", quark.display());
    std::fs::write(config, yaml).unwrap();
    let b = Bridge::launch("the_quark_works_without_the_language_server", Some(Path::new(config)));
    assert_eq!(b.ok("lsp.available", Value::Null), json!(false));
    let error = b.err("lsp.start", json!({ "capabilities": {} }));
    assert_eq!(error.code, -32000);
    assert!(error.message.contains("LanguageServer"), "{error:?}");
    assert_eq!(b.eval("1 + 2")["value"], 3);
}
