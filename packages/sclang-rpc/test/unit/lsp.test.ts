import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import type { Message, NotificationMessage, RequestMessage } from "vscode-languageserver-protocol";
import { SclangClient } from "../../src/client.ts";
import { LspSession, REQUEST_FAILED } from "../../src/lsp.ts";
import { FakeTransport, line } from "./fakes.ts";

function session(timeout?: number) {
  const transport = new FakeTransport();
  const lsp = new LspSession(new SclangClient(transport, { token: "9f2c" }), { timeout });
  const received: Message[] = [];
  lsp.reader.listen((message) => received.push(message));
  return { transport, lsp, received };
}

function request(id: number | string, method: string, params: object = {}): RequestMessage {
  return { jsonrpc: "2.0", id, method, params };
}

function notification(method: string, params: object = {}): NotificationMessage {
  return { jsonrpc: "2.0", method, params };
}

/** The LSP messages that reached sclang, in lsp.message notifications. */
function toSclang(transport: FakeTransport): unknown[] {
  return transport.sent
    .filter(({ message }) => message.method === "lsp.message")
    .map(({ message }) => JSON.parse((message.params as { message: string }).message));
}

/** Delivers `message` as the quark does: as text, in an lsp notification. */
function fromSclang(transport: FakeTransport, message: object) {
  transport.deliver(line({ jsonrpc: "2.0", method: "lsp", params: { message: JSON.stringify(message) } }));
}

test("initialize starts the language server with the capabilities of the client", async () => {
  const { transport, lsp, received } = session();
  const capabilities = { textDocument: { hover: {} } };
  await lsp.writer.write(request(1, "initialize", { capabilities }));
  const start = transport.last();
  assert.deepEqual([start.method, start.params], ["lsp.start", { capabilities }]);
  transport.deliver(line({ jsonrpc: "2.0", id: start.id, result: { hoverProvider: {} } }));
  await sleep(0);
  const result = { capabilities: { hoverProvider: {} }, serverInfo: { name: "LanguageServer.quark" } };
  assert.deepEqual(received, [{ jsonrpc: "2.0", id: 1, result }]);
});

test("a failed start answers initialize with the error", async () => {
  const { transport, lsp, received } = session();
  await lsp.writer.write(request(1, "initialize"));
  const error = { code: -32000, message: "the LanguageServer quark is not installed" };
  transport.deliver(line({ jsonrpc: "2.0", id: transport.last().id, error }));
  await sleep(0);
  assert.deepEqual(received, [{ jsonrpc: "2.0", id: 1, error }]);
});

test("the lifecycle messages stay out of sclang", async () => {
  const { transport, lsp, received } = session();
  await lsp.writer.write(notification("initialized"));
  await lsp.writer.write(request(1, "shutdown"));
  await lsp.writer.write(notification("exit"));
  await lsp.writer.write(notification("textDocument/didOpen"));
  assert.deepEqual(received, [{ jsonrpc: "2.0", id: 1, result: null }]);
  assert.deepEqual(toSclang(transport), [notification("textDocument/didOpen")]);
});

test("messages reach sclang in order, and its messages reach the client", async () => {
  const { transport, lsp, received } = session(50);
  await lsp.writer.write(notification("textDocument/didOpen"));
  await lsp.writer.write(request(7, "textDocument/hover"));
  assert.deepEqual(toSclang(transport), [notification("textDocument/didOpen"), request(7, "textDocument/hover")]);
  fromSclang(transport, { id: 7, result: { contents: "SinOsc" } });
  fromSclang(transport, { id: "sclang-server-request-0", method: "workspace/configuration", params: {} });
  await sleep(100);
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 7, result: { contents: "SinOsc" } },
    { jsonrpc: "2.0", id: "sclang-server-request-0", method: "workspace/configuration", params: {} },
  ]);
});

test("a request without response fails after the timeout", async () => {
  const { lsp, received } = session(50);
  await lsp.writer.write(request(3, "textDocument/selectionRange"));
  await sleep(100);
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 3, error: { code: REQUEST_FAILED, message: "no response from the language server within 0.05 s" } },
  ]);
});

test("a request that cannot leave fails at once", async () => {
  const { transport, lsp, received } = session();
  transport.close();
  await lsp.writer.write(request(4, "textDocument/hover"));
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 4, error: { code: REQUEST_FAILED, message: "the bridge with sclang is not connected" } },
  ]);
});

test("a response with the number of an id of digits ends the wait", async () => {
  const { transport, lsp, received } = session(50);
  await lsp.writer.write(request("12", "textDocument/hover"));
  fromSclang(transport, { id: 12, result: null });
  await sleep(100);
  assert.deepEqual(received, [{ jsonrpc: "2.0", id: 12, result: null }]);
});

test("a cancelled request reaches sclang and waits no more", async () => {
  const { transport, lsp, received } = session(50);
  await lsp.writer.write(request(5, "textDocument/completion"));
  await lsp.writer.write(notification("$/cancelRequest", { id: 5 }));
  await sleep(100);
  assert.deepEqual(received, []);
  assert.equal(toSclang(transport).length, 2);
});

test("the reader keeps the messages that arrive before it listens", () => {
  const transport = new FakeTransport();
  const lsp = new LspSession(new SclangClient(transport, { token: "9f2c" }));
  fromSclang(transport, { id: 1, result: null });
  const received: Message[] = [];
  const listening = lsp.reader.listen((message) => received.push(message));
  fromSclang(transport, { method: "window/logMessage", params: {} });
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 1, result: null },
    { jsonrpc: "2.0", method: "window/logMessage", params: {} },
  ]);
  listening.dispose();
  fromSclang(transport, { id: 2, result: null });
  assert.equal(received.length, 2);
});

test("a disposed session stops its timers and ignores sclang", async () => {
  const { transport, lsp, received } = session(50);
  await lsp.writer.write(request(6, "textDocument/hover"));
  lsp.dispose();
  fromSclang(transport, { method: "window/logMessage", params: {} });
  await sleep(100);
  assert.deepEqual(received, []);
});
