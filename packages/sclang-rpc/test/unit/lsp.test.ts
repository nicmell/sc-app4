import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { SclangClient } from "../../src/client.ts";
import { notificationGuards } from "../../src/guards.ts";
import { LspSession, REQUEST_FAILED } from "../../src/lsp.ts";

import { FakeTransport, reply } from "./fakes.ts";

import type {
  Message,
  NotificationMessage,
  RequestMessage,
} from "vscode-languageserver-protocol";

import type { NotificationParams } from "../../src/protocol.ts";

function session(timeout?: number) {
  const transport = new FakeTransport();
  const lsp = new LspSession(new SclangClient(transport), { timeout });
  const received: Message[] = [];
  lsp.reader.listen((message) => received.push(message));
  return { transport, lsp, received };
}

function request(
  id: number | string,
  method: string,
  params: object = {},
): RequestMessage {
  return { jsonrpc: "2.0", id, method, params };
}

function notification(
  method: string,
  params: object = {},
): NotificationMessage {
  return { jsonrpc: "2.0", method, params };
}

/** The params of the lsp.message notifications that reached sclang, which have the type of the notification lsp. */
function toSclangParams(transport: FakeTransport): NotificationParams<"lsp">[] {
  return transport.sent
    .filter(({ message }) => message["method"] === "lsp.message")
    .map(({ message }) => {
      const params = message["params"];
      assert.ok(notificationGuards.lsp(params), JSON.stringify(params));
      return params;
    });
}

/** The LSP messages that reached sclang, in lsp.message notifications. */
function toSclang(transport: FakeTransport): unknown[] {
  return toSclangParams(transport).map(({ message }): unknown =>
    JSON.parse(message),
  );
}

/** Delivers `message` as the quark does: as text, in an lsp notification. */
function fromSclang(transport: FakeTransport, message: object) {
  transport.deliver(
    reply({
      jsonrpc: "2.0",
      method: "lsp",
      params: { message: JSON.stringify(message) },
    }),
  );
}

test("initialize starts the language server with the capabilities of the client", async () => {
  const { transport, lsp, received } = session();
  const capabilities = { textDocument: { hover: {} } };
  await lsp.writer.write(request(1, "initialize", { capabilities }));
  const start = transport.last();
  assert.deepEqual(
    [start["method"], start["params"]],
    ["lsp.start", { capabilities }],
  );
  transport.deliver(
    reply({ jsonrpc: "2.0", id: start["id"], result: { hoverProvider: {} } }),
  );
  await sleep(0);
  const result = {
    capabilities: { hoverProvider: {} },
    serverInfo: { name: "LanguageServer.quark" },
  };
  assert.deepEqual(received, [{ jsonrpc: "2.0", id: 1, result }]);
});

test("a failed start answers initialize with the error", async () => {
  const { transport, lsp, received } = session();
  await lsp.writer.write(request(1, "initialize"));
  const error = {
    code: -32000,
    message: "the LanguageServer quark is not installed",
  };
  transport.deliver(
    reply({ jsonrpc: "2.0", id: transport.last()["id"], error }),
  );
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
  assert.deepEqual(toSclang(transport), [
    notification("textDocument/didOpen"),
    request(7, "textDocument/hover"),
  ]);
  fromSclang(transport, { id: 7, result: { contents: "SinOsc" } });
  fromSclang(transport, {
    id: "sclang-server-request-0",
    method: "workspace/configuration",
    params: {},
  });
  await sleep(100);
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 7, result: { contents: "SinOsc" } },
    {
      jsonrpc: "2.0",
      id: "sclang-server-request-0",
      method: "workspace/configuration",
      params: {},
    },
  ]);
});

test("a request without response fails after the timeout", async () => {
  const { lsp, received } = session(50);
  await lsp.writer.write(request(3, "textDocument/selectionRange"));
  await sleep(100);
  assert.deepEqual(received, [
    {
      jsonrpc: "2.0",
      id: 3,
      error: {
        code: REQUEST_FAILED,
        message: "no response from the language server within 0.05 s",
      },
    },
  ]);
});

test("a request that cannot leave fails at once", async () => {
  const { transport, lsp, received } = session();
  transport.close();
  await lsp.writer.write(request(4, "textDocument/hover"));
  assert.deepEqual(received, [
    {
      jsonrpc: "2.0",
      id: 4,
      error: {
        code: REQUEST_FAILED,
        message: "the bridge with sclang is not connected",
      },
    },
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
  const lsp = new LspSession(new SclangClient(transport));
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

const bytes = (text: string) => new TextEncoder().encode(text).length;

test("a long message reaches sclang in parts cut between whole characters", async () => {
  const { transport, lsp } = session();
  const didOpen = notification("textDocument/didOpen", {
    textDocument: { text: "😀".repeat(20_000) },
  });
  await lsp.writer.write(didOpen);
  const parts = toSclangParams(transport);
  assert.ok(parts.length > 2, `${parts.length} parts`);
  assert.ok(
    parts.slice(0, -1).some((part) => bytes(part.message) < 30_000),
    "no boundary fell inside a character",
  );
  for (const [index, part] of parts.entries()) {
    assert.ok(
      bytes(part.message) <= 30_000,
      `part ${index}: ${bytes(part.message)} bytes`,
    );
    assert.ok(
      !part.message.includes("\u{FFFD}"),
      `part ${index} has a broken character`,
    );
    assert.equal(part.more, index < parts.length - 1 ? true : undefined);
  }
  assert.deepEqual(
    JSON.parse(parts.map((part) => part.message).join("")),
    didOpen,
  );
});

test("the parts of a long message of sclang reach the client as one message", () => {
  const { transport, received } = session();
  const whole = JSON.stringify({
    id: 9,
    result: { contents: "è".repeat(40_000) },
  });
  transport.deliver(
    reply({
      jsonrpc: "2.0",
      method: "lsp",
      params: { message: whole.slice(0, 30_000), more: true },
    }),
  );
  assert.deepEqual(received, []);
  transport.deliver(
    reply({
      jsonrpc: "2.0",
      method: "lsp",
      params: { message: whole.slice(30_000) },
    }),
  );
  assert.deepEqual(received, [
    { jsonrpc: "2.0", id: 9, result: { contents: "è".repeat(40_000) } },
  ]);
});

test("onLost reports a language server that stopped running", () => {
  const { transport, lsp } = session();
  let lost = 0;
  lsp.onLost(() => lost++);
  transport.deliver(
    reply({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32003, message: "the language server has not started" },
    }),
  );
  transport.deliver(
    reply({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32602, message: "params must be an object" },
    }),
  );
  assert.equal(lost, 1);
});
