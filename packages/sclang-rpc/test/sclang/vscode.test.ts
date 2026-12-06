// The language server under sclang -i vscode, where the LanguageServer quark serves VS Code: the editor gets a
// connection of its own, which the providers of VS Code answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Session, sleep } from "./harness.ts";

const URI = "file:///untitled.scd";
const FILTERED = ["selectionRangeProvider", "documentFormattingProvider", "documentOnTypeFormattingProvider", "codeLensProvider",
  "definitionProvider", "declarationProvider", "implementationProvider", "referencesProvider"];
const HOVER_PROVIDER = "LSPConnection.providers['textDocument/hover'].identityHash";

/** sclang as VS Code starts it, with the LanguageServer quark initialized, and no SCLANG_LSP_PORT. */
function startUnderVsCode(name: string): Promise<Session> {
  return Session.start(name, { vscode: true, lsp: true, env: { SCLANG_LSP_PORT: undefined } });
}

function position(line: number, character: number) {
  return { textDocument: { uri: URI }, position: { line, character } };
}

/** Starts the editor's connection and opens `text` as URI, then waits until the quark has it. */
async function openDocument(b: Session, text: string) {
  await b.ok("lsp.start", { capabilities: {}, port: b.lsp!.port });
  await b.lspSend({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: URI, languageId: "supercollider", version: 1, text } } });
  await b.lspRequest(1000, "textDocument/hover", position(0, 0));
}

test("under -i vscode, lsp.start reuses the providers of VS Code", async () => {
  await using b = await startUnderVsCode("under_vscode_lsp_start_reuses_the_providers_of_vscode");
  assert.equal(b.info.ide, "vscode");
  assert.equal(await b.ok("lsp.available"), true);
  const provider = (await b.eval(HOVER_PROVIDER)).value;
  const capabilities = await b.ok("lsp.start", { capabilities: {}, port: b.lsp!.port });
  const expected = structuredClone(b.vscode!.capabilities);
  for (const key of FILTERED) delete expected[key];
  expected.textDocumentSync = { ...expected.textDocumentSync, change: 1 };
  assert.deepEqual(capabilities, expected);
  assert.equal((await b.eval(HOVER_PROVIDER)).value, provider);
  assert.equal(b.lsp!.connections, 1);
});

test("under -i vscode, the editor gets its answers on its channel, and VS Code gets nothing", async () => {
  await using b = await startUnderVsCode("under_vscode_the_editor_gets_its_answers_on_its_channel");
  await openDocument(b, "SinOsc.\nSinOsc.ar(\n");
  const seen = b.vscode!.received.length;
  const completion = await b.lspRequest(1, "textDocument/completion", { ...position(0, 7), context: { triggerKind: 2, triggerCharacter: "." } }, "Lsp.CompletionList | null");
  const labels = completion.result.items.map((item: { label: string }) => item.label);
  assert.ok(labels.includes("ar") && labels.includes("kr"), labels.slice(0, 10).join(", "));
  const hover = await b.lspRequest(2, "textDocument/hover", position(0, 2), "Lsp.Hover | null");
  assert.ok(hover.result.contents.value.includes("SinOsc : PureUGen"), hover.result.contents.value);
  const signature = await b.lspRequest(3, "textDocument/signatureHelp", position(1, 10));
  assert.match(signature.result.signatures[0].label, /^Meta_SinOsc:ar\(freq/);
  await sleep(500);
  assert.deepEqual(b.vscode!.received.slice(seen), []);

  const own = "file:///vscode.scd";
  b.vscode!.send({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: own, languageId: "supercollider", version: 1, text: "SinOsc" } } });
  const reply = await b.vscode!.request(100, "textDocument/hover", { textDocument: { uri: own }, position: { line: 0, character: 2 } });
  assert.ok(reply.result.contents.value.includes("SinOsc"), JSON.stringify(reply));
  assert.ok(!b.lsp!.received.some((body) => JSON.parse(body).id === 100), "the answer to VS Code reached the editor");
});

test("under -i vscode, a change of the whole text after non-ASCII text keeps the text", async () => {
  await using b = await startUnderVsCode("under_vscode_a_change_of_the_whole_text_keeps_the_text");
  await openDocument(b, '"è".postln; Sin\n');
  await b.lspSend({ jsonrpc: "2.0", method: "textDocument/didChange", params: { textDocument: { uri: URI, version: 2 }, contentChanges: [{ text: '"è".postln; SinOsc.\n' }] } });
  await b.lspRequest(1, "textDocument/hover", position(0, 14));
  assert.equal((await b.eval(`LSPDocument.findByQUuid("${URI}").string.split(Char.nl).first`)).value, '"è".postln; SinOsc.');
});

test("under -i vscode, document.setCurrent finds the documents of the quark", async () => {
  await using b = await startUnderVsCode("under_vscode_document_set_current_finds_the_documents_of_the_quark");
  await openDocument(b, "1 + 2\n");
  assert.deepEqual(await b.ok("document.setCurrent", { uri: URI }), { uri: URI });
  assert.equal((await b.eval("Document.current.quuid")).value, URI);
});

test("under -i vscode without VS Code, lsp.start registers the providers", async () => {
  await using b = await Session.start("under_vscode_without_vscode_lsp_start_registers_the_providers", { ide: "vscode", lsp: true });
  const capabilities = await b.ok("lsp.start", { capabilities: { textDocument: { synchronization: {}, hover: { contentFormat: ["markdown"] } } } });
  assert.equal(capabilities.textDocumentSync.change, 1);
  assert.ok("hoverProvider" in capabilities, JSON.stringify(capabilities));
  await b.lspSend({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: URI, languageId: "supercollider", version: 1, text: "SinOsc" } } });
  const hover = await b.lspRequest(1, "textDocument/hover", position(0, 2), "Lsp.Hover | null");
  assert.ok(hover.result.contents.value.includes("SinOsc"), JSON.stringify(hover));
});
