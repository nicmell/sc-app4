import assert from "node:assert/strict";

import { test } from "@rstest/core";

import {
  DISCONNECTED,
  INVALID_RESPONSE,
  NOT_CONNECTED,
  RpcError,
  SclangClient,
  TIMEOUT,
} from "../../src/client.ts";

import { FakeTransport, oscMessage, reply } from "./fakes.ts";

function connected(timeout?: number) {
  const transport = new FakeTransport();
  return { transport, client: new SclangClient(transport, { timeout }) };
}

test("responses reach their callers in any order", async () => {
  const { transport, client } = connected();
  const first = client.call("example.scope", { index: 2 });
  const second = client.call("hello");
  assert.deepEqual(
    transport.sent.map((request) => request.message),
    [
      {
        jsonrpc: "2.0",
        id: "1",
        method: "example.scope",
        params: { index: 2 },
      },
      { jsonrpc: "2.0", id: "2", method: "hello" },
    ],
  );
  transport.deliver(reply({ jsonrpc: "2.0", id: "2", result: "second" }));
  transport.deliver(reply({ jsonrpc: "2.0", id: "1", result: { scope: "1" } }));
  assert.deepEqual(await Promise.all([first, second]), [
    { scope: "1" },
    "second",
  ]);
});

test("an error becomes an RpcError with its code and data", async () => {
  const { transport, client } = connected();
  const call = client.request("eval", { code: "nil.foo" });
  const error = {
    code: -32000,
    message: "boom",
    data: { class: "DoesNotUnderstandError" },
  };
  transport.deliver(reply({ jsonrpc: "2.0", id: "1", error }));
  await assert.rejects(call, (failure) => {
    assert.ok(failure instanceof RpcError);
    assert.deepEqual(
      [failure.code, failure.message, failure.data],
      [-32000, "boom", { class: "DoesNotUnderstandError" }],
    );
    return true;
  });
});

test("notifications reach their listeners, and other responses go to the strays", () => {
  const { transport, client } = connected();
  const changed: unknown[] = [];
  const all: unknown[] = [];
  const strays: unknown[] = [];
  client.on("envChanged", (params) => changed.push(params.key));
  client.onNotification((method, params) => all.push([method, params]));
  client.onStray((message) => strays.push(message));
  transport.deliver(reply({ jsonrpc: "2.0", id: "99", result: 1 }));
  transport.deliver(oscMessage("/rpc", "s", ["not json"]));
  transport.deliver(
    reply({
      jsonrpc: "2.0",
      method: "envChanged",
      params: { key: "a", ref: null },
    }),
  );
  assert.deepEqual(changed, ["a"]);
  assert.deepEqual(all, [["envChanged", { key: "a", ref: null }]]);
  assert.deepEqual(strays, [{ jsonrpc: "2.0", id: "99", result: 1 }]);
});

test("a notification has no id", () => {
  const { transport, client } = connected();
  client.notify("lsp.message", { message: "{}" });
  assert.deepEqual(transport.last(), {
    jsonrpc: "2.0",
    method: "lsp.message",
    params: { message: "{}" },
  });
});

test("a timeout forgets the request", async () => {
  const { transport, client } = connected(50);
  await assert.rejects(
    client.call("hello"),
    (error) => error instanceof RpcError && error.code === TIMEOUT,
  );
  const strays: unknown[] = [];
  client.onStray((message) => strays.push(message));
  transport.deliver(reply({ jsonrpc: "2.0", id: "1", result: "late" }));
  assert.equal(strays.length, 1);
  const next = client.call("hello", undefined, { timeout: Infinity });
  transport.deliver(reply({ jsonrpc: "2.0", id: "2", result: "on time" }));
  assert.equal(await next, "on time");
});

test("a closed connection fails the waiting calls and the later ones", async () => {
  const { transport, client } = connected();
  const waiting = client.request("hello");
  transport.close();
  await assert.rejects(
    waiting,
    (error) => error instanceof RpcError && error.code === DISCONNECTED,
  );
  await assert.rejects(
    client.request("hello"),
    (error) => error instanceof RpcError && error.code === NOT_CONNECTED,
  );
});

test("unreachable fails the pending requests at once, and reaches its listeners", async () => {
  const { transport, client } = connected();
  const call = client.request("hello");
  const seen: string[] = [];
  client.on("unreachable", (params) => seen.push(params.message));
  const message = "no sclang listens at 127.0.0.1:57120";
  transport.deliver(
    reply({ jsonrpc: "2.0", method: "unreachable", params: { message } }),
  );
  await assert.rejects(call, (failure) => {
    assert.ok(failure instanceof RpcError);
    assert.deepEqual([failure.code, failure.message], [NOT_CONNECTED, message]);
    return true;
  });
  assert.deepEqual(seen, [message]);
});

test("a JSON string at another address than /rpc reaches no listener and no stray", () => {
  const { transport, client } = connected();
  const seen: unknown[] = [];
  client.onNotification((method) => seen.push(method));
  client.onStray((message) => seen.push(message));
  transport.deliver(
    oscMessage("/other", "s", [
      JSON.stringify({ jsonrpc: "2.0", method: "envChanged", params: {} }),
    ]),
  );
  assert.deepEqual(seen, []);
});

test("onOsc gets the arguments of the messages of its address, never /rpc", () => {
  const { transport, client } = connected();
  const scope: unknown[] = [];
  const rpc: unknown[] = [];
  const off = client.onOsc("/example/scope", (args) => scope.push(args));
  client.onOsc("/rpc", (args) => rpc.push(args));
  transport.deliver(oscMessage("/example/scope", "iif", [1, 2, 0.5]));
  transport.deliver(oscMessage("/example/other", "i", [3]));
  transport.deliver(
    reply({
      jsonrpc: "2.0",
      method: "envChanged",
      params: { key: "a", ref: null },
    }),
  );
  off();
  transport.deliver(oscMessage("/example/scope", "i", [4]));
  assert.deepEqual(scope, [[1, 2, 0.5]]);
  assert.deepEqual(rpc, []);
});

test("a result that does not match its type in protocol.ts rejects with INVALID_RESPONSE", async () => {
  const { transport, client } = connected();
  const call = client.request("unpin", { name: "p" });
  transport.deliver(
    reply({ jsonrpc: "2.0", id: "1", result: { removed: "yes" } }),
  );
  await assert.rejects(
    call,
    (failure) =>
      failure instanceof RpcError && failure.code === INVALID_RESPONSE,
  );
});

test("a notification whose params do not match protocol.ts reaches no listener of its method, but onNotification", () => {
  const { transport, client } = connected();
  const changed: unknown[] = [];
  const all: unknown[] = [];
  client.on("envChanged", (params) => changed.push(params));
  client.onNotification((method, params) => all.push([method, params]));
  transport.deliver(
    reply({ jsonrpc: "2.0", method: "envChanged", params: { key: 1 } }),
  );
  assert.deepEqual(changed, []);
  assert.deepEqual(all, [["envChanged", { key: 1 }]]);
});

test("an error with a code that protocol.ts does not list becomes -32000", async () => {
  const { transport, client } = connected();
  const call = client.request("pin", { target: { env: "a" }, name: "p" });
  transport.deliver(
    reply({ jsonrpc: "2.0", id: "1", error: { code: 7, message: "odd" } }),
  );
  await assert.rejects(
    call,
    (failure) => failure instanceof RpcError && failure.code === -32000,
  );
});
