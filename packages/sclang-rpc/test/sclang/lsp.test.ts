// The language server behind the bridge, and the documents.
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { test } from "node:test";
import type { Message } from "vscode-languageserver-protocol";
import { LspSession } from "../../src/lsp.ts";
import { QUARK, Session, sleep, TIMEOUT } from "./harness.ts";

function clientCapabilities() {
  return {
    textDocument: {
      synchronization: { didSave: true },
      completion: { completionItem: { snippetSupport: true } },
      hover: { contentFormat: ["markdown"] },
      signatureHelp: {}, definition: {}, references: {}, documentSymbol: {}, foldingRange: {},
      codeLens: {}, selectionRange: {}, formatting: {}, onTypeFormatting: {},
    },
    workspace: { configuration: true },
  };
}

/** Starts the language server, if needed, and opens `text` as the document `uri`. */
async function openDocument(b: Session, uri: string, text: string) {
  await b.ok("lsp.start", { capabilities: clientCapabilities() });
  await b.lspSend({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, languageId: "supercollider", version: 1, text } } });
}

function position(uri: string, line: number, character: number) {
  return { textDocument: { uri }, position: { line, character } };
}

function completionAfterDot(uri: string, line: number, character: number) {
  return { ...position(uri, line, character), context: { triggerKind: 2, triggerCharacter: "." } };
}

function hoverText(hover: any): string {
  const value = hover.result?.contents?.value;
  if (typeof value !== "string") throw new Error(`no hover text in ${JSON.stringify(hover)}`);
  return value;
}

test("lsp starts once without UDP ports", async () => {
  await using b = await Session.start("lsp_starts_once_without_udp_ports", { lsp: true });
  assert.equal(await b.ok("lsp.available"), true);
  const capabilities = await b.ok("lsp.start", { capabilities: clientCapabilities() });
  const providers = ["hoverProvider", "completionProvider", "signatureHelpProvider", "documentSymbolProvider",
    "foldingRangeProvider", "textDocumentSync"];
  for (const provider of providers) assert.ok(provider in capabilities, `no ${provider} in ${JSON.stringify(capabilities)}`);
  const absent = ["selectionRangeProvider", "documentFormattingProvider", "documentOnTypeFormattingProvider", "codeLensProvider",
    "definitionProvider", "declarationProvider", "implementationProvider", "referencesProvider"];
  for (const provider of absent) {
    assert.ok(!(provider in capabilities), `${provider} in ${JSON.stringify(capabilities)}`);
  }
  assert.equal(capabilities.textDocumentSync.change, 2);
  assert.deepEqual(await b.ok("lsp.start", { capabilities: {} }), capabilities);
  assert.equal(b.lsp?.connections, 1);
  assert.equal((await b.eval("TestStartUp.runs")).value, 1);
  b.stdin('"lsp started".postln');
  await b.postContaining("lsp started");
  assert.ok(!b.post.includes("LSP READY"), "the quark opened its UDP port");
  assert.ok(!b.post.includes("ERROR: Qt"), `lsp.start called Qt outside AppClock:\n${b.post}`);
});

test("without SCLANG_LSP_PORT, lsp.start dials the port of the page", async () => {
  await using b = await Session.start("without_sclang_lsp_port_lsp_start_dials_the_port_of_the_page", { lsp: true, env: { SCLANG_LSP_PORT: undefined } });
  assert.equal(await b.ok("lsp.available"), true);
  const error = await b.err("lsp.start", { capabilities: {} });
  assert.deepEqual([error.code, error.message], [-32000, "no port for the language server: the page gives none, and sclang has no SCLANG_LSP_PORT"]);
  await b.ok("lsp.start", { capabilities: clientCapabilities(), port: b.lsp!.port });
  assert.equal(b.lsp?.connections, 1);
});

test("after a recompile, lsp.start dials the bridge again", async () => {
  await using b = await Session.start("after_a_recompile_lsp_start_dials_the_bridge_again", { lsp: true });
  const uri = "inmemory://model/6.scd";
  await openDocument(b, uri, "SinOsc.ar(440);\n");
  assert.ok(hoverText(await b.lspRequest(1, "textDocument/hover", position(uri, 0, 3))).includes("SinOsc"));
  b.stdin("thisProcess.recompile");
  // The shutdown of the class library closes the connection, in NetAddr.disconnectAll.
  await b.lsp?.closed(30_000);
  await b.answered();
  await openDocument(b, uri, "SinOsc.ar(440);\n");
  assert.equal(b.lsp?.connections, 2);
  assert.ok(hoverText(await b.lspRequest(2, "textDocument/hover", position(uri, 0, 3))).includes("SinOsc"));
});

test("lsp answers through the bridge", async () => {
  await using b = await Session.start("lsp_answers_through_the_bridge", { lsp: true });
  const uri = "inmemory://model/1.scd";
  await openDocument(b, uri, "SinOsc.ar(440);\n(\nvar a = 2;\na + 1\n)\n");
  const hover = await b.lspRequest(1, "textDocument/hover", position(uri, 0, 3), "Lsp.Hover | null");
  assert.ok(hoverText(hover).includes("SinOsc"), JSON.stringify(hover));
  const completion = await b.lspRequest(2, "textDocument/completion", completionAfterDot(uri, 0, 7), "Lsp.CompletionList | null");
  const items: any[] = completion.result.items;
  assert.ok(items.some((item) => item.label === "ar"), `no ar in ${items.length} items`);
  // Larger than a datagram, in one message of the TCP connection.
  assert.ok(JSON.stringify(completion).length > 65_507, `the completion fits one datagram: ${JSON.stringify(completion).length} bytes`);
  // The quark sends signature documentation without value, and ranges with an extra depth in
  // symbols, so protocol.ts would reject those two responses. It sends symbols only for URIs that
  // end with .scd.
  const signature = await b.lspRequest(3, "textDocument/signatureHelp", position(uri, 0, 10));
  const label: string = signature.result.signatures[0].label;
  assert.ok(label.startsWith("Meta_SinOsc:ar("), label);
  const document = { textDocument: { uri } };
  const folding = await b.lspRequest(4, "textDocument/foldingRange", document, "Lsp.FoldingRange[] | null");
  assert.equal(folding.result[0].startLine, 1, JSON.stringify(folding));
  const symbols = await b.lspRequest(5, "textDocument/documentSymbol", document);
  assert.ok(Array.isArray(symbols.result) && symbols.result.length > 0, JSON.stringify(symbols));
});

test("lsp.start reuses the providers that another client of the quark registered", async () => {
  await using b = await Session.start("lsp_start_reuses_the_providers_of_another_client", { quarkClient: true, lsp: true });
  const provider = "LSPConnection.providers['textDocument/hover'].identityHash";
  const before = (await b.eval(provider)).value;
  const capabilities = await b.ok("lsp.start", { capabilities: clientCapabilities() });
  const expected = { ...b.quarkClient!.capabilities };
  for (const key of ["selectionRangeProvider", "documentFormattingProvider", "documentOnTypeFormattingProvider", "codeLensProvider",
    "definitionProvider", "declarationProvider", "implementationProvider", "referencesProvider"]) delete expected[key];
  assert.deepEqual(capabilities, expected);
  assert.equal((await b.eval(provider)).value, before);
  const uri = "inmemory://model/reuse.scd";
  await openDocument(b, uri, "SinOsc\n");
  const seen = b.quarkClient!.received.length;
  assert.ok(hoverText(await b.lspRequest(1, "textDocument/hover", position(uri, 0, 2), "Lsp.Hover | null")).includes("SinOsc"));
  await sleep(300);
  assert.deepEqual(b.quarkClient!.received.slice(seen), []);
});

test("lsp positions count UTF-16 units", async () => {
  await using b = await Session.start("lsp_positions_count_utf16_units", { lsp: true });
  const uri = "inmemory://model/2.scd";
  await openDocument(b, uri, 'SinOsc.ar(440);\n"èèèèèèèè"; SinOsc.ar(440);\n"😀"; SinOsc.ar(440);\n');
  for (const [id, line, character] of [[1, 1, 14], [2, 2, 7]]) {
    const hover = await b.lspRequest(id, "textDocument/hover", position(uri, line, character), "Lsp.Hover | null");
    assert.ok(hoverText(hover).includes("SinOsc"), `line ${line}: ${JSON.stringify(hover)}`);
  }
  const completion = await b.lspRequest(3, "textDocument/completion", completionAfterDot(uri, 1, 19));
  assert.ok(completion.result.items.some((item: any) => item.label === "ar"));
  const signature = await b.lspRequest(4, "textDocument/signatureHelp", position(uri, 1, 22));
  assert.ok(signature.result.signatures[0].label.startsWith("Meta_SinOsc:ar("));

  const edited = "inmemory://model/3.scd";
  await openDocument(b, edited, '"è"; x = 1;\n');
  const change = { range: { start: { line: 0, character: 9 }, end: { line: 0, character: 10 } }, text: "2" };
  await b.lspSend({ jsonrpc: "2.0", method: "textDocument/didChange", params: { textDocument: { uri: edited, version: 2 }, contentChanges: [change] } });
  // The quark applies didChange later, on AppClock: a response that follows it means it is done.
  await b.lspRequest(5, "textDocument/hover", position(edited, 0, 5));
  const text = await b.eval(`Document.findByQUuid(${JSON.stringify(edited)}).text`);
  assert.equal(text.value, '"è"; x = 2;\n');

  const large = "inmemory://model/4.scd";
  const lines = Array.from({ length: 1100 }, (_, i) => `x = SinOsc.ar(${i}); // ${"pad ".repeat(40)}\n`).join("");
  assert.ok(lines.length > 200_000);
  await openDocument(b, large, lines);
  const hover = await b.lspRequest(6, "textDocument/hover", position(large, 1099, 6));
  assert.ok(hoverText(hover).includes("SinOsc"), JSON.stringify(hover));
});

test("documents hold the current document and its environment", async () => {
  await using b = await Session.start("documents_hold_the_current_document_and_its_environment");
  const uri = "inmemory://model/5.scd";
  assert.deepEqual(await b.ok("document.setCurrent", { uri }), { uri });
  assert.equal((await b.eval("Document.current.quuid")).value, uri);
  await b.ok("eval", { code: "~local = 3", document: uri });
  assert.equal((await b.eval(`Document.findByQUuid(${JSON.stringify(uri)}).envir[\\local]`)).value, 3);
  assert.equal((await b.eval("~local")).value, null);
});

test("the lsp session runs over the channel of the bridge", async () => {
  await using b = await Session.start("the_lsp_session_runs_over_the_channel_of_the_bridge", { lsp: true });
  const session = new LspSession(b.client, b.lsp!.channel());
  const received: any[] = [];
  session.reader.listen((message) => received.push(message));
  const send = (message: object) => session.writer.write(message as Message);
  const answer = async (id: number) => {
    const deadline = Date.now() + TIMEOUT;
    for (;;) {
      const message = received.find((message) => message.id === id && !("method" in message));
      if (message) return message;
      if (Date.now() > deadline) throw new Error(`no answer to ${id} in ${JSON.stringify(received)}`);
      await sleep(10);
    }
  };
  const uri = "inmemory://model/1.scd";
  await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: clientCapabilities() } });
  const capabilities = (await answer(1)).result.capabilities;
  assert.ok("hoverProvider" in capabilities, JSON.stringify(capabilities));
  await send({ jsonrpc: "2.0", method: "initialized", params: {} });
  const textDocument = { uri, languageId: "supercollider", version: 1, text: "SinOsc.ar(440);\n" };
  await send({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument } });
  await send({ jsonrpc: "2.0", id: 2, method: "textDocument/hover", params: position(uri, 0, 3) });
  const hover = await answer(2);
  assert.equal(hover.jsonrpc, "2.0");
  assert.ok(hoverText(hover).includes("SinOsc"), JSON.stringify(hover));
  await send({ jsonrpc: "2.0", id: 3, method: "shutdown" });
  assert.equal((await answer(3)).result, null);
  await send({ jsonrpc: "2.0", method: "exit" });
  await send({ jsonrpc: "2.0", id: 4, method: "initialize", params: { capabilities: {} } });
  assert.deepEqual((await answer(4)).result.capabilities, capabilities);
  assert.equal(b.lsp?.connections, 1);
  session.dispose();
});

test("the quark works without the language server", async () => {
  const yaml = `includePaths:\n  - ${realpathSync(QUARK)}\nexcludePaths: []\npostInlineWarnings: false\n`;
  await using b = await Session.start("the_quark_works_without_the_language_server", { yaml });
  assert.equal(await b.ok("lsp.available"), false);
  const error = await b.err("lsp.start", { capabilities: {} });
  assert.equal(error.code, -32000);
  assert.ok(error.message.includes("LanguageServer"), error.message);
  assert.equal((await b.eval("1 + 2")).value, 3);
});
