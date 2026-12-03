//! The methods of TauriIPC, and the JSON-RPC transport of every method.

use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use super::{Bridge, Check, TIMEOUT, handle};
use crate::hub::Status;
use crate::rpc;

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
    assert_eq!(hello["apis"], json!(["document.setCurrent", "lsp.available", "lsp.message", "lsp.start", "source.read"]));
}

#[test]
#[ignore]
fn methods_and_apis_repeat_hello() {
    let b = Bridge::start("methods_and_apis_repeat_hello");
    assert_eq!(b.ok("methods", Value::Null), b.ready["methods"]);
    assert_eq!(b.ok("apis", Value::Null), json!(["document.setCurrent", "lsp.available", "lsp.message", "lsp.start", "source.read"]));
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
