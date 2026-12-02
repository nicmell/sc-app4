import assert from "node:assert/strict";
import { test } from "node:test";
import { TauriMessageReader, TauriMessageWriter } from "./lspTransport.ts";

test("the reader delivers the messages of its source, also those that arrive before listen", () => {
  const source = { onmessage: () => {} };
  const reader = new TauriMessageReader(source);
  source.onmessage({ jsonrpc: "2.0", id: 1, result: null });
  const received = [];
  const listening = reader.listen((message) => received.push(message));
  source.onmessage({ jsonrpc: "2.0", method: "lsp/test" });
  assert.deepEqual(received, [{ jsonrpc: "2.0", id: 1, result: null }, { jsonrpc: "2.0", method: "lsp/test" }]);
  listening.dispose();
  source.onmessage({ jsonrpc: "2.0", id: 2, result: null });
  assert.equal(received.length, 2);
});

test("the writer passes each message to send, and reports a failure", async () => {
  const sent = [];
  const writer = new TauriMessageWriter(async (message) => sent.push(message));
  await writer.write({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.deepEqual(sent, [{ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }]);

  const failing = new TauriMessageWriter(async () => {
    throw "command lsp_send not found";
  });
  const errors = [];
  failing.onError((error) => errors.push(error));
  const message = { jsonrpc: "2.0", method: "exit" };
  await assert.rejects(failing.write(message), /lsp_send not found/);
  assert.equal(errors.length, 1);
  assert.equal(errors[0][1], message);
});
