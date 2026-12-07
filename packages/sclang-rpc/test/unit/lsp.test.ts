import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import type { Message, NotificationMessage, RequestMessage } from "vscode-languageserver-protocol";
import { SclangClient } from "../../src/client.ts";
import { bridgeChannel, LspSession, REQUEST_FAILED, type LspChannel } from "../../src/lsp.ts";
import { FakeBridgeTransport, FakeTransport, line } from "./fakes.ts";

/** A channel that keeps what the session sends, and delivers what the test gives it. */
class FakeChannel implements LspChannel {
  readonly sent: string[] = [];
  closed = false;
  private readonly messages = new Set<(text: string) => void>();
  private readonly closes = new Set<() => void>();

  send(text: string) {
    if (this.closed) throw new Error("the channel of the language server is closed");
    this.sent.push(text);
  }

  onMessage(listener: (text: string) => void) {
    this.messages.add(listener);
    return () => this.messages.delete(listener);
  }

  onClose(listener: () => void) {
    this.closes.add(listener);
    return () => this.closes.delete(listener);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const listener of [...this.closes]) listener();
  }

  /** Delivers `message` as the bridge does: the JSON of the quark, with its newline. */
  deliver(message: object) {
    for (const listener of [...this.messages]) listener(`${JSON.stringify(message)}\n`);
  }
}

function session(timeout?: number) {
  const transport = new FakeTransport();
  const channel = new FakeChannel();
  const lsp = new LspSession(new SclangClient(transport), channel, { port: 57132, capabilities: { hoverProvider: true }, timeout });
  const received: Message[] = [];
  lsp.reader.listen((message) => received.push(message));
  return { transport, channel, lsp, received };
}

function request(id: number | string, method: string, params: object = {}): RequestMessage {
  return { jsonrpc: "2.0", id, method, params };
}

function notification(method: string, params: object = {}): NotificationMessage {
  return { jsonrpc: "2.0", method, params };
}

/** The LSP messages that reached the channel. */
function toSclang(channel: FakeChannel): unknown[] {
  return channel.sent.map((text) => JSON.parse(text));
}

test("initialize starts the language server for the client, and answers the capabilities of the session", async () => {
  const { transport, lsp, received } = session();
  const capabilities = { textDocument: { hover: {} } };
  await lsp.writer.write(request(1, "initialize", { capabilities }));
  const start = transport.last();
  assert.deepEqual([start.method, start.params], ["lsp.start", { capabilities, port: 57132 }]);
  transport.deliver(line({ jsonrpc: "2.0", id: start.id, result: null }));
  await sleep(0);
  const result = { capabilities: { hoverProvider: true }, serverInfo: { name: "LanguageServer.quark" } };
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
  const { channel, lsp, received } = session();
  await lsp.writer.write(notification("initialized"));
  await lsp.writer.write(request(1, "shutdown"));
  await lsp.writer.write(notification("exit"));
  await lsp.writer.write(notification("textDocument/didOpen"));
  assert.deepEqual(received, [{ jsonrpc: "2.0", id: 1, result: null }]);
  assert.deepEqual(toSclang(channel), [notification("textDocument/didOpen")]);
});

test("messages reach sclang in order, and its messages reach the client", async () => {
  const { channel, lsp, received } = session(50);
  await lsp.writer.write(notification("textDocument/didOpen"));
  await lsp.writer.write(request(7, "textDocument/hover"));
  assert.deepEqual(toSclang(channel), [notification("textDocument/didOpen"), request(7, "textDocument/hover")]);
  channel.deliver({ id: 7, result: { contents: "SinOsc" } });
  channel.deliver({ id: "sclang-server-request-0", method: "workspace/configuration", params: {} });
  await sleep(100);
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 7, result: { contents: "SinOsc" } },
    { jsonrpc: "2.0", id: "sclang-server-request-0", method: "workspace/configuration", params: {} },
  ]);
});

test("a long message reaches sclang whole, in one message of the channel", async () => {
  const { channel, lsp } = session();
  const didOpen = notification("textDocument/didOpen", { textDocument: { text: "😀".repeat(40_000) } });
  await lsp.writer.write(didOpen);
  assert.deepEqual(toSclang(channel), [didOpen]);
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
  const { channel, lsp, received } = session();
  channel.close();
  await lsp.writer.write(request(4, "textDocument/hover"));
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 4, error: { code: REQUEST_FAILED, message: "the channel of the language server is closed" } },
  ]);
});

test("a response with the number of an id of digits ends the wait", async () => {
  const { channel, lsp, received } = session(50);
  await lsp.writer.write(request("12", "textDocument/hover"));
  channel.deliver({ id: 12, result: null });
  await sleep(100);
  assert.deepEqual(received, [{ jsonrpc: "2.0", id: 12, result: null }]);
});

test("a cancelled request reaches sclang and waits no more", async () => {
  const { channel, lsp, received } = session(50);
  await lsp.writer.write(request(5, "textDocument/completion"));
  await lsp.writer.write(notification("$/cancelRequest", { id: 5 }));
  await sleep(100);
  assert.deepEqual(received, []);
  assert.equal(toSclang(channel).length, 2);
});

test("the reader keeps the messages that arrive before it listens", () => {
  const channel = new FakeChannel();
  const lsp = new LspSession(new SclangClient(new FakeTransport()), channel, { port: 57132, capabilities: {} });
  channel.deliver({ id: 1, result: null });
  const received: Message[] = [];
  const listening = lsp.reader.listen((message) => received.push(message));
  channel.deliver({ method: "window/logMessage", params: {} });
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 1, result: null },
    { jsonrpc: "2.0", method: "window/logMessage", params: {} },
  ]);
  listening.dispose();
  channel.deliver({ id: 2, result: null });
  assert.equal(received.length, 2);
});

test("a disposed session stops its timers, ignores sclang, and closes its channel", async () => {
  const { channel, lsp, received } = session(50);
  let lost = 0;
  lsp.onLost(() => lost++);
  await lsp.writer.write(request(6, "textDocument/hover"));
  lsp.dispose();
  channel.deliver({ method: "window/logMessage", params: {} });
  await sleep(100);
  assert.deepEqual(received, []);
  assert.deepEqual([channel.closed, lost], [true, 0]);
});

test("onLost reports a channel that closed, as when sclang recompiles", () => {
  const { channel, lsp } = session();
  let lost = 0;
  lsp.onLost(() => lost++);
  channel.close();
  assert.equal(lost, 1);
});

test("bridgeChannel carries the messages /lsp both ways, and closes at /lsp/closed", () => {
  const transport = new FakeBridgeTransport();
  const channel = bridgeChannel(transport);
  const got: string[] = [];
  let closes = 0;
  channel.onMessage((json) => got.push(json));
  channel.onClose(() => (closes += 1));
  channel.send('{"id":1}');
  transport.deliverLsp('{"id":1,"result":null}\n');
  transport.closeLsp();
  transport.deliverLsp('{"id":2}\n');
  transport.closeLsp();
  assert.deepEqual([transport.lsp, got, closes], [['{"id":1}'], ['{"id":1,"result":null}\n'], 1]);
  assert.throws(() => channel.send("{}"), /closed/);
});

test("bridgeChannel closes with the WebSocket, and its own close ends it without the event", () => {
  const closedWithSocket = new FakeBridgeTransport();
  let closes = 0;
  bridgeChannel(closedWithSocket).onClose(() => (closes += 1));
  closedWithSocket.close();
  const transport = new FakeBridgeTransport();
  const channel = bridgeChannel(transport);
  channel.onClose(() => (closes += 10));
  channel.close();
  transport.closeLsp();
  assert.equal(closes, 1);
  assert.throws(() => channel.send("{}"), /closed/);
  assert.throws(() => bridgeChannel(closedWithSocket).send("{}"), /closed/);
});
