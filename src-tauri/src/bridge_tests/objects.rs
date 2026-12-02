//! The methods of TauriObjects: inspect, perform, release, roots, pins and subscriptions.

use std::time::Duration;

use serde_json::{Value, json};

use super::{Bridge, handle};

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
