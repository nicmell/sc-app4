import assert from "node:assert/strict";
import { test } from "node:test";
import { DISCONNECTED, NOT_CONNECTED, RpcError, SclangClient, TIMEOUT } from "../../src/client.ts";
import type { ScopePage } from "../../src/protocol.ts";
import { FakeTransport, line, scopePart } from "./fakes.ts";

function connected(timeout?: number) {
  const transport = new FakeTransport();
  return { transport, client: new SclangClient(transport, { timeout }) };
}

test("responses reach their callers in any order", async () => {
  const { transport, client } = connected();
  const first = client.request("eval", { code: "1" });
  const second = client.request("hello");
  assert.deepEqual(
    transport.sent.map((request) => request.message),
    [
      { jsonrpc: "2.0", id: "1", method: "eval", params: { code: "1" } },
      { jsonrpc: "2.0", id: "2", method: "hello" },
    ],
  );
  transport.deliver(line({ jsonrpc: "2.0", id: "2", result: "second" }));
  transport.deliver(line({ jsonrpc: "2.0", id: "1", result: "first" }));
  assert.deepEqual(await Promise.all([first, second]), ["first", "second"]);
});

test("an error becomes an RpcError with its code and data", async () => {
  const { transport, client } = connected();
  const call = client.request("eval", { code: "nil.foo" });
  const error = { code: -32000, message: "boom", data: { class: "DoesNotUnderstandError" } };
  transport.deliver(line({ jsonrpc: "2.0", id: "1", error }));
  await assert.rejects(call, (failure) => {
    assert.ok(failure instanceof RpcError);
    assert.deepEqual([failure.code, failure.message, failure.data], [-32000, "boom", { class: "DoesNotUnderstandError" }]);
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
  transport.deliver(line({ jsonrpc: "2.0", id: "99", result: 1 }));
  transport.deliver(new TextEncoder().encode("not json\n\n"));
  transport.deliver(line({ jsonrpc: "2.0", method: "envChanged", params: { key: "a", ref: null } }));
  assert.deepEqual(changed, ["a"]);
  assert.deepEqual(all, [["envChanged", { key: "a", ref: null }]]);
  assert.deepEqual(strays, [{ jsonrpc: "2.0", id: "99", result: 1 }]);
});

test("a notification has no id", () => {
  const { transport, client } = connected();
  client.notify("lsp.message", { message: "{}" });
  assert.deepEqual(transport.last(), { jsonrpc: "2.0", method: "lsp.message", params: { message: "{}" } });
});

test("a call on a closed transport fails at once", async () => {
  const { transport, client } = connected();
  transport.close();
  assert.ok(client.closed);
  await assert.rejects(client.request("hello"), (error) => error instanceof RpcError && error.code === NOT_CONNECTED);
  assert.throws(() => client.notify("lsp.message"), (error) => error instanceof RpcError && error.code === NOT_CONNECTED);
});

test("a timeout forgets the request", async () => {
  const { transport, client } = connected(50);
  await assert.rejects(client.request("hello"), (error) => error instanceof RpcError && error.code === TIMEOUT);
  const strays: unknown[] = [];
  client.onStray((message) => strays.push(message));
  transport.deliver(line({ jsonrpc: "2.0", id: "1", result: "late" }));
  assert.equal(strays.length, 1);
  const next = client.request("hello", undefined, { timeout: Infinity });
  transport.deliver(line({ jsonrpc: "2.0", id: "2", result: "on time" }));
  assert.equal(await next, "on time");
});

test("a closed connection fails the waiting calls and the later ones", async () => {
  const { transport, client } = connected();
  const waiting = client.request("hello");
  transport.close();
  await assert.rejects(waiting, (error) => error instanceof RpcError && error.code === DISCONNECTED);
  await assert.rejects(client.request("hello"), (error) => error instanceof RpcError && error.code === NOT_CONNECTED);
});

test("unreachable fails the pending requests at once", async () => {
  const { transport, client } = connected();
  const call = client.request("hello");
  const seen: string[] = [];
  client.on("unreachable", (params) => seen.push(params.message));
  const message = "no sclang listens at 127.0.0.1:57120";
  transport.deliver(line({ jsonrpc: "2.0", method: "unreachable", params: { message } }));
  await assert.rejects(call, (failure) => {
    assert.ok(failure instanceof RpcError);
    assert.deepEqual([failure.code, failure.message], [NOT_CONNECTED, message]);
    return true;
  });
  assert.deepEqual(seen, [message]);
});

test("a response after an OSC message still reaches its caller", async () => {
  const { transport, client } = connected();
  const call = client.request("hello");
  transport.deliver(scopePart(1, 1, 1, 4, 0, [10, 0.5]));
  transport.deliver(line({ jsonrpc: "2.0", id: "1", result: "after the part" }));
  assert.equal(await call, "after the part");
});

test("the parts of a page, in any order, reach the listeners of scope as one page", () => {
  const { transport, client } = connected();
  const pages: ScopePage[] = [];
  const all: string[] = [];
  client.on("scope", (page) => pages.push(page));
  client.onNotification((method) => all.push(method));
  transport.deliver(scopePart(2, 5, 2, 3, 4, [5, 6]));
  transport.deliver(scopePart(3, 1, 1, 1, 0, [9]));
  transport.deliver(scopePart(2, 5, 2, 3, 0, [1, 2, 3, 4]));
  assert.deepEqual(pages, [
    { scope: "3", page: 1, numChannels: 1, frames: 1, data: new Float32Array([9]) },
    { scope: "2", page: 5, numChannels: 2, frames: 3, data: new Float32Array([1, 2, 3, 4, 5, 6]) },
  ]);
  assert.deepEqual(all, []);
});

test("a newer page drops an older one, and late parts go nowhere", () => {
  const { transport, client } = connected();
  const pages: number[] = [];
  client.on("scope", (page) => pages.push(page.page));
  transport.deliver(scopePart(1, 1, 1, 4, 0, [0, 0]));
  transport.deliver(scopePart(1, 2, 1, 2, 0, [1, 1]));
  transport.deliver(scopePart(1, 1, 1, 4, 2, [0, 0]));
  transport.deliver(scopePart(1, 2, 1, 2, 0, [1, 1]));
  transport.deliver(scopePart(1, 3, 1, 2, 1, [1, 1]));
  assert.deepEqual(pages, [2]);
});
