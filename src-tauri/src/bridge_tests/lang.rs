//! The methods of TauriLang: eval, history, classes and classInfo.

use std::time::Duration;

use serde_json::{Value, json};

use super::{Bridge, TIMEOUT, handle};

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
