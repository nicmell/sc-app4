// The language server behind the bridge, and the documents.
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { test } from "node:test";

import { isRecord } from "../../src/guards.ts";
import { LspSession } from "../../src/lsp.ts";

import { isLspResponse, QUARK, Session, sleep, TIMEOUT } from "./harness.ts";

import type { LspResponse } from "./harness.ts";
import type {
  NotificationMessage,
  RequestMessage,
} from "vscode-languageserver-protocol";

function clientCapabilities() {
  return {
    textDocument: {
      synchronization: { didSave: true },
      completion: { completionItem: { snippetSupport: true } },
      hover: { contentFormat: ["markdown"] },
      signatureHelp: {},
      definition: {},
      references: {},
      documentSymbol: {},
      foldingRange: {},
      codeLens: {},
      selectionRange: {},
      formatting: {},
      onTypeFormatting: {},
    },
    workspace: { configuration: true },
  };
}

/** Starts the language server, if needed, and opens `text` as the document `uri`. */
async function openDocument(b: Session, uri: string, text: string) {
  await b.ok("lsp.start", { capabilities: clientCapabilities() });
  await b.lspSend({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: {
      textDocument: { uri, languageId: "supercollider", version: 1, text },
    },
  });
}

function position(uri: string, line: number, character: number) {
  return { textDocument: { uri }, position: { line, character } };
}

function completionAfterDot(uri: string, line: number, character: number) {
  return {
    ...position(uri, line, character),
    context: { triggerKind: 2, triggerCharacter: "." },
  };
}

/** The text of the hover in `response`. */
function hoverText(response: LspResponse): string {
  const { result } = response;
  const contents = isRecord(result) ? result["contents"] : undefined;
  const value = isRecord(contents) ? contents["value"] : undefined;
  if (typeof value !== "string") {
    throw new TypeError(`no hover text in ${JSON.stringify(response)}`);
  }
  return value;
}

function isLabeled(value: unknown): value is { label: string } {
  return isRecord(value) && typeof value["label"] === "string";
}

/** The labels under `key` in the result of `response`: of the items of a completion list, or of the signatures of a signature help. */
function labels(response: LspResponse, key: "items" | "signatures"): string[] {
  const { result } = response;
  const entries: unknown = isRecord(result) ? result[key] : undefined;
  if (!Array.isArray(entries) || !entries.every((entry) => isLabeled(entry))) {
    throw new TypeError(`no ${key} with labels in ${JSON.stringify(response)}`);
  }
  return entries.map((entry) => entry.label);
}

/** The start line of each folding range in `response`. */
function foldingLines(response: LspResponse): unknown[] {
  const { result } = response;
  if (!Array.isArray(result)) {
    throw new TypeError(`no folding ranges in ${JSON.stringify(response)}`);
  }
  return result.map((range: unknown) =>
    isRecord(range) ? range["startLine"] : undefined,
  );
}

/** The capabilities of the server in its response to initialize. */
function serverCapabilities(response: LspResponse): Record<string, unknown> {
  const { result } = response;
  const capabilities = isRecord(result) ? result["capabilities"] : undefined;
  if (!isRecord(capabilities)) {
    throw new TypeError(`no capabilities in ${JSON.stringify(response)}`);
  }
  return capabilities;
}

test("lsp starts once without UDP ports", async () => {
  await using b = await Session.start("lsp_starts_once_without_udp_ports");
  assert.equal(await b.ok("lsp.available"), true);
  const capabilities = await b.ok("lsp.start", {
    capabilities: clientCapabilities(),
  });
  const providers = [
    "hoverProvider",
    "completionProvider",
    "signatureHelpProvider",
    "documentSymbolProvider",
    "foldingRangeProvider",
    "textDocumentSync",
  ];
  for (const provider of providers) {
    assert.ok(
      provider in capabilities,
      `no ${provider} in ${JSON.stringify(capabilities)}`,
    );
  }
  const absent = [
    "selectionRangeProvider",
    "documentFormattingProvider",
    "documentOnTypeFormattingProvider",
    "codeLensProvider",
    "definitionProvider",
    "declarationProvider",
    "implementationProvider",
    "referencesProvider",
  ];
  for (const provider of absent) {
    assert.ok(
      !(provider in capabilities),
      `${provider} in ${JSON.stringify(capabilities)}`,
    );
  }
  assert.deepEqual(await b.ok("lsp.start", { capabilities: {} }), capabilities);
  assert.equal(await b.value("TestStartUp.runs"), 1);
  b.stdin('"lsp started".postln');
  await b.postContaining("lsp started");
  assert.ok(!b.post.includes("LSP READY"), "the quark opened its UDP port");
  assert.ok(
    !b.post.includes("ERROR: Qt"),
    `lsp.start called Qt outside AppClock:\n${b.post}`,
  );
});

test("lsp answers through the bridge", async () => {
  await using b = await Session.start("lsp_answers_through_the_bridge");
  const uri = "inmemory://model/1.scd";
  await openDocument(b, uri, "SinOsc.ar(440);\n(\nvar a = 2;\na + 1\n)\n");
  const hover = await b.lspRequest(
    1,
    "textDocument/hover",
    position(uri, 0, 3),
    "Lsp.Hover | null",
  );
  assert.ok(hoverText(hover).includes("SinOsc"), JSON.stringify(hover));
  const completion = await b.lspRequest(
    2,
    "textDocument/completion",
    completionAfterDot(uri, 0, 7),
    "Lsp.CompletionList | null",
  );
  const items = labels(completion, "items");
  assert.ok(items.includes("ar"), `no ar in ${items.length} items`);
  // Larger than a datagram, so it arrived in parts.
  assert.ok(
    JSON.stringify(completion).length > 65_507,
    `the completion fits one datagram: ${JSON.stringify(completion).length} bytes`,
  );
  // The quark sends signature documentation without value, and ranges with an extra depth in
  // symbols, so protocol.ts would reject those two responses. It sends symbols only for URIs that
  // end with .scd.
  const signature = await b.lspRequest(
    3,
    "textDocument/signatureHelp",
    position(uri, 0, 10),
  );
  const [label = ""] = labels(signature, "signatures");
  assert.ok(label.startsWith("Meta_SinOsc:ar("), label);
  const document = { textDocument: { uri } };
  const folding = await b.lspRequest(
    4,
    "textDocument/foldingRange",
    document,
    "Lsp.FoldingRange[] | null",
  );
  assert.equal(foldingLines(folding)[0], 1, JSON.stringify(folding));
  const symbols = await b.lspRequest(
    5,
    "textDocument/documentSymbol",
    document,
  );
  assert.ok(
    Array.isArray(symbols.result) && symbols.result.length > 0,
    JSON.stringify(symbols),
  );
});

test("lsp positions count UTF-16 units", async () => {
  await using b = await Session.start("lsp_positions_count_utf16_units");
  const uri = "inmemory://model/2.scd";
  await openDocument(
    b,
    uri,
    'SinOsc.ar(440);\n"èèèèèèèè"; SinOsc.ar(440);\n"😀"; SinOsc.ar(440);\n',
  );
  const hovers: [id: number, line: number, character: number][] = [
    [1, 1, 14],
    [2, 2, 7],
  ];
  for (const [id, line, character] of hovers) {
    const hover = await b.lspRequest(
      id,
      "textDocument/hover",
      position(uri, line, character),
      "Lsp.Hover | null",
    );
    assert.ok(
      hoverText(hover).includes("SinOsc"),
      `line ${line}: ${JSON.stringify(hover)}`,
    );
  }
  const completion = await b.lspRequest(
    3,
    "textDocument/completion",
    completionAfterDot(uri, 1, 19),
  );
  assert.ok(labels(completion, "items").includes("ar"));
  const signature = await b.lspRequest(
    4,
    "textDocument/signatureHelp",
    position(uri, 1, 22),
  );
  const [label = ""] = labels(signature, "signatures");
  assert.ok(label.startsWith("Meta_SinOsc:ar("), label);

  const edited = "inmemory://model/3.scd";
  await openDocument(b, edited, '"è"; x = 1;\n');
  const change = {
    range: {
      start: { line: 0, character: 9 },
      end: { line: 0, character: 10 },
    },
    text: "2",
  };
  await b.lspSend({
    jsonrpc: "2.0",
    method: "textDocument/didChange",
    params: {
      textDocument: { uri: edited, version: 2 },
      contentChanges: [change],
    },
  });
  // The quark applies didChange later, on AppClock: a response that follows it means it is done.
  await b.lspRequest(5, "textDocument/hover", position(edited, 0, 5));
  const text = await b.eval(
    `Document.findByQUuid(${JSON.stringify(edited)}).text`,
  );
  assert.equal(text.value, '"è"; x = 2;\n');

  const large = "inmemory://model/4.scd";
  const lines = Array.from(
    { length: 1100 },
    (_, index) => `x = SinOsc.ar(${index}); // ${"pad ".repeat(40)}\n`,
  ).join("");
  assert.ok(lines.length > 200_000);
  await openDocument(b, large, lines);
  const hover = await b.lspRequest(
    6,
    "textDocument/hover",
    position(large, 1099, 6),
  );
  assert.ok(hoverText(hover).includes("SinOsc"), JSON.stringify(hover));
});

test("documents hold the current document and its environment", async () => {
  await using b = await Session.start(
    "documents_hold_the_current_document_and_its_environment",
  );
  const uri = "inmemory://model/5.scd";
  assert.deepEqual(await b.ok("document.setCurrent", { uri }), { uri });
  assert.equal(await b.value("Document.current.quuid"), uri);
  await b.ok("eval", { code: "~local = 3", document: uri });
  assert.equal(
    await b.value(
      String.raw`Document.findByQUuid(${JSON.stringify(uri)}).envir[\local]`,
    ),
    3,
  );
  assert.equal(await b.value("~local"), null);
});

test("the lsp session runs over the real bridge", async () => {
  await using b = await Session.start(
    "the_lsp_session_runs_over_the_real_bridge",
  );
  const session = new LspSession(b.client);
  const received: unknown[] = [];
  session.reader.listen((message) => received.push(message));
  const send = async (message: RequestMessage | NotificationMessage) => {
    await session.writer.write(message);
  };
  const answer = async (id: number): Promise<LspResponse> => {
    const deadline = Date.now() + TIMEOUT;
    for (;;) {
      const response = received.find((message) => isLspResponse(message, id));
      if (response) {
        return response;
      }
      if (Date.now() > deadline) {
        throw new Error(`no answer to ${id} in ${JSON.stringify(received)}`);
      }
      await sleep(10);
    }
  };
  const uri = "inmemory://model/1.scd";
  await send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { capabilities: clientCapabilities() },
  });
  const capabilities = serverCapabilities(await answer(1));
  assert.ok("hoverProvider" in capabilities, JSON.stringify(capabilities));
  await send({ jsonrpc: "2.0", method: "initialized", params: {} });
  const textDocument = {
    uri,
    languageId: "supercollider",
    version: 1,
    text: "SinOsc.ar(440);\n",
  };
  await send({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument },
  });
  await send({
    jsonrpc: "2.0",
    id: 2,
    method: "textDocument/hover",
    params: position(uri, 0, 3),
  });
  const hover = await answer(2);
  assert.partialDeepStrictEqual(hover, { jsonrpc: "2.0" });
  assert.ok(hoverText(hover).includes("SinOsc"), JSON.stringify(hover));
  await send({ jsonrpc: "2.0", id: 3, method: "shutdown" });
  const shutdown = await answer(3);
  assert.equal(shutdown.result, null);
  await send({ jsonrpc: "2.0", method: "exit" });
  await send({
    jsonrpc: "2.0",
    id: 4,
    method: "initialize",
    params: { capabilities: {} },
  });
  assert.deepEqual(serverCapabilities(await answer(4)), capabilities);
  const hello = await b.ok("hello");
  assert.equal(hello.protocol, 7);
  session.dispose();
});

test("the quark works without the language server", async () => {
  const yaml = `includePaths:\n  - ${realpathSync(QUARK)}\nexcludePaths: []\npostInlineWarnings: false\n`;
  await using b = await Session.start(
    "the_quark_works_without_the_language_server",
    { yaml },
  );
  assert.equal(await b.ok("lsp.available"), false);
  const error = await b.err("lsp.start", { capabilities: {} });
  assert.equal(error.code, -32000);
  assert.ok(error.message.includes("LanguageServer"), error.message);
  assert.equal(await b.value("1 + 2"), 3);
});
