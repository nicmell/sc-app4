import assert from "node:assert/strict";
import { test } from "node:test";

import { NOT_CONNECTED, SclangClient } from "../../src/client.ts";
import { createSclangService } from "../../src/service.ts";

import { FakeTransport, oscMessage, reply } from "./fakes.ts";

import type { RpcError } from "../../src/client.ts";
import type { Connection } from "../../src/connection.ts";

/** A transport that answers each request with the result of its method in `answers`, or null. */
class AnsweringTransport extends FakeTransport {
  answers: Record<string, unknown>;

  constructor(answers: Record<string, unknown> = {}) {
    super();
    this.answers = answers;
  }

  override send(bytes: Uint8Array) {
    super.send(bytes);
    const { id, method } = this.last();
    if (id === undefined) {
      return;
    }
    queueMicrotask(() => {
      this.deliver(
        reply({
          jsonrpc: "2.0",
          id,
          result:
            typeof method === "string" ? (this.answers[method] ?? null) : null,
        }),
      );
    });
  }
}

/** A connection whose ready client the test sets. */
function fakeConnection() {
  let ready: SclangClient | undefined;
  const listeners = new Set<(client: SclangClient | undefined) => void>();
  const connection: Connection = {
    onStatus: () => () => {},
    onClient(listener) {
      listener(ready);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    current: () => ready,
    ready: () => ready,
    greet() {},
  };
  const setReady = (next: SclangClient | undefined) => {
    ready = next;
    for (const listener of [...listeners]) {
      listener(next);
    }
  };
  return { connection, setReady };
}

const bus = (handle: number) => ({
  class: "Bus",
  string: "Bus(control, 0, 1, localhost)",
  expandable: true,
  handle,
});
const changed = (subscription: string) =>
  reply({
    jsonrpc: "2.0",
    method: "changed",
    params: {
      subscription,
      ref: { class: "Float", string: "1.0", expandable: false, value: 1 },
    },
  });

test("hello and release of every handle are refused before they reach sclang", async () => {
  const transport = new AnsweringTransport();
  const { connection, setReady } = fakeConnection();
  setReady(new SclangClient(transport));
  const service = createSclangService(connection);
  await assert.rejects(
    // @ts-expect-error: the type of a SclangService leaves hello out, as its code does
    service.request("hello"),
    (error: RpcError) => error.code === -32600,
  );
  await assert.rejects(
    service.request("release", { all: true }),
    (error: RpcError) => error.code === -32600,
  );
  assert.equal(transport.sent.length, 0);
});

test("a call while sclang does not answer rejects with NOT_CONNECTED", async () => {
  const service = createSclangService(fakeConnection().connection);
  await assert.rejects(
    service.request("eval", { code: "1" }),
    (error: RpcError) => error.code === NOT_CONNECTED,
  );
});

test("dispose unsubscribes and releases what its user created", async () => {
  const transport = new AnsweringTransport({
    perform: bus(7),
    subscribe: { subscription: "3", ref: bus(8) },
    unsubscribe: { removed: true },
    release: { released: 2, live: 0 },
  });
  const { connection, setReady } = fakeConnection();
  setReady(new SclangClient(transport));
  const service = createSclangService(connection);
  await service.request("perform", {
    target: { env: "freq" },
    selector: "set",
    args: [{ float: 440 }],
  });
  await service.request("subscribe", { target: { env: "freq" } });
  await service.dispose();
  assert.deepEqual(
    transport.sent.map(({ message }) => [message["method"], message["params"]]),
    [
      [
        "perform",
        { target: { env: "freq" }, selector: "set", args: [{ float: 440 }] },
      ],
      ["subscribe", { target: { env: "freq" } }],
      ["unsubscribe", { subscription: "3" }],
      ["release", { handles: [7, 8] }],
    ],
  );
});

test("a new client forgets the handles of the old one, and onReady follows the connection", async () => {
  const old = new AnsweringTransport({ perform: bus(7) });
  const next = new AnsweringTransport();
  const { connection, setReady } = fakeConnection();
  setReady(new SclangClient(old));
  const service = createSclangService(connection);
  const states: boolean[] = [];
  service.onReady((ready) => states.push(ready));
  await service.request("perform", {
    target: { env: "freq" },
    selector: "value",
  });
  setReady(undefined);
  setReady(new SclangClient(next));
  await service.dispose();
  assert.deepEqual(states, [true, false, true]);
  assert.equal(next.sent.length, 0);
});

test("a listener of notifications moves to the new client", () => {
  const old = new AnsweringTransport();
  const next = new AnsweringTransport();
  const { connection, setReady } = fakeConnection();
  setReady(new SclangClient(old));
  const service = createSclangService(connection);
  const seen: string[] = [];
  service.on("changed", (params) => seen.push(params.subscription));
  old.deliver(changed("1"));
  setReady(new SclangClient(next));
  old.deliver(changed("stale"));
  next.deliver(changed("2"));
  assert.deepEqual(seen, ["1", "2"]);
});

test("call refuses the methods of rpc, and collects the handles of its result", async () => {
  const transport = new AnsweringTransport({
    "example.make": bus(9),
    release: { released: 1, live: 0 },
  });
  const { connection, setReady } = fakeConnection();
  setReady(new SclangClient(transport));
  const service = createSclangService(connection);
  await assert.rejects(
    service.call("rpc.hello"),
    (error: RpcError) => error.code === -32600,
  );
  await assert.rejects(
    service.call("rpc.release", { all: true }),
    (error: RpcError) => error.code === -32600,
  );
  assert.equal(transport.sent.length, 0);
  await service.call("example.make");
  await service.dispose();
  assert.deepEqual(
    transport.sent.map(({ message }) => [message["method"], message["params"]]),
    [
      ["example.make", undefined],
      ["release", { handles: [9] }],
    ],
  );
});

test("a listener of OSC messages moves to the new client", () => {
  const old = new AnsweringTransport();
  const next = new AnsweringTransport();
  const { connection, setReady } = fakeConnection();
  setReady(new SclangClient(old));
  const service = createSclangService(connection);
  const seen: unknown[] = [];
  service.onOsc("/example/scope", (args) => seen.push(args[0]));
  old.deliver(oscMessage("/example/scope", "i", [1]));
  setReady(new SclangClient(next));
  old.deliver(oscMessage("/example/scope", "i", [99]));
  next.deliver(oscMessage("/example/scope", "i", [2]));
  assert.deepEqual(seen, [1, 2]);
});
