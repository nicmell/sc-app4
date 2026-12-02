//! The language server behind the bridge, the documents, and the LSP session of the Rust core.

use std::sync::mpsc;
use std::time::Instant;

use serde_json::{Value, json};

use super::{Bridge, TIMEOUT};
use crate::lsp::Lsp;

impl Bridge {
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
    let b = Bridge::start("the_lsp_session_runs_over_the_real_bridge");
    let lsp = Lsp::new(b.sclang.clone(), &b.hub);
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
    assert_eq!(b.ok("hello", Value::Null)["protocol"], 3);
}

#[test]
#[ignore]
fn the_quark_works_without_the_language_server() {
    let quark = std::fs::canonicalize(concat!(env!("CARGO_MANIFEST_DIR"), "/../quarks/TauriIPC")).unwrap();
    let yaml = format!("includePaths:\n  - {}\nexcludePaths: []\npostInlineWarnings: false\n", quark.display());
    let b = Bridge::launch("the_quark_works_without_the_language_server", Some(&yaml)).wait_ready();
    assert_eq!(b.ok("lsp.available", Value::Null), json!(false));
    let error = b.err("lsp.start", json!({ "capabilities": {} }));
    assert_eq!(error.code, -32000);
    assert!(error.message.contains("LanguageServer"), "{error:?}");
    assert_eq!(b.eval("1 + 2")["value"], 3);
}
