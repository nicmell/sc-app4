import assert from "node:assert/strict";
import { test } from "node:test";
import { DISCONNECTED, NOT_CONNECTED, RpcError, SclangClient, TIMEOUT } from "../../src/client.ts";
import { decodeBlobMessage, FakeTransport, line } from "./fakes.ts";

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
  client.notify("document.setCurrent", { uri: "inmemory://model/1.scd" });
  assert.deepEqual(transport.last(), { jsonrpc: "2.0", method: "document.setCurrent", params: { uri: "inmemory://model/1.scd" } });
});

test("sendStdin sends /stdio/send with the text as UTF-8, and no request", () => {
  const { transport, client } = connected();
  client.sendStdin("città 😀\f");
  const frame = transport.frames.at(-1);
  assert.ok(frame);
  const { address, blob } = decodeBlobMessage(frame);
  assert.deepEqual([address, new TextDecoder().decode(blob)], ["/stdio/send", "città 😀\f"]);
  assert.equal(transport.sent.length, 0);
  transport.close();
  assert.throws(() => client.sendStdin("x"), (error) => error instanceof RpcError && error.code === NOT_CONNECTED);
});

test("a call on a closed transport fails at once", async () => {
  const { transport, client } = connected();
  transport.close();
  assert.ok(client.closed);
  await assert.rejects(client.request("hello"), (error) => error instanceof RpcError && error.code === NOT_CONNECTED);
  assert.throws(() => client.notify("document.setCurrent"), (error) => error instanceof RpcError && error.code === NOT_CONNECTED);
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
