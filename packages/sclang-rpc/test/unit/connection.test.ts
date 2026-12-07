import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { NOT_CONNECTED, RpcError } from "../../src/client.ts";
import { decodeMessage } from "../../src/codec.ts";
import { connectSclang, type Status } from "../../src/connection.ts";
import { bridgeMessage, decodeRequest, FakeWebSocket, line } from "./fakes.ts";

async function waitFor(check: () => boolean, timeout = 5_000) {
  for (const start = Date.now(); !check(); await sleep(10)) {
    if (Date.now() - start > timeout) throw new Error("the wait timed out");
  }
}

/**
 * A connection over a FakeWebSocket, once it is open: the connection, the socket, and every status so far. At the end of
 * `t`, the socket closes with 4002, as when another page takes the bridge: the connection then stops.
 */
async function connected(t: TestContext) {
  FakeWebSocket.install(t);
  const connection = connectSclang({ url: "ws://bridge" });
  const states: Status[] = [];
  connection.onStatus((status) => states.push(status));
  await waitFor(() => FakeWebSocket.last !== undefined);
  const socket = FakeWebSocket.last!;
  t.after(() => socket.close(4002));
  await sleep(0);
  return { connection, socket, states };
}

/** The addresses of the messages that the page sent that are not requests. */
function orders(socket: FakeWebSocket): string[] {
  return socket.sent.map((frame) => decodeMessage(frame)?.address ?? "").filter((address) => address !== "/rpc");
}

const answered = new WeakMap<FakeWebSocket, number>();

/** Answers the next hello of the page that has no answer yet, as a sclang with `pid`, once the page sent it. */
async function answerHello(socket: FakeWebSocket, pid: number) {
  const hellos = () => socket.sent.filter((frame) => decodeMessage(frame)?.address === "/rpc" && decodeRequest(frame).message.method === "hello");
  const count = answered.get(socket) ?? 0;
  await waitFor(() => hellos().length > count);
  answered.set(socket, hellos().length);
  const { message } = decodeRequest(hellos().at(-1)!);
  const info = { protocol: 7, version: "3.14.1", ide: "rpc", langPort: 57120, pid, transport: "udp", methods: [], apis: [] };
  socket.deliver(bridgeMessage("/rpc", line({ jsonrpc: "2.0", id: message.id, result: info })));
}

/** A connection whose sclang with `pid` answered hello. */
async function ready(t: TestContext, pid: number) {
  const opened = await connected(t);
  opened.socket.deliver(bridgeMessage("/start", pid));
  await answerHello(opened.socket, pid);
  await waitFor(() => opened.states.at(-1)?.state === "ready");
  return opened;
}

const last = (states: Status[]) => states.at(-1);

test("the status goes from connecting to starting at /start, and to ready when hello answers", async (t) => {
  const { connection, socket, states } = await connected(t);
  assert.deepEqual(states, [{ state: "connecting" }]);
  socket.deliver(bridgeMessage("/start", 42));
  assert.deepEqual(last(states), { state: "starting" });
  await answerHello(socket, 42);
  await waitFor(() => last(states)?.state === "ready");
  assert.equal((last(states) as { info: { pid: number } }).info.pid, 42);
  assert.ok(connection.ready());
});

test("a new WebSocket after bridge-gone makes the status connecting until /start", async (t) => {
  const { socket, states } = await connected(t);
  socket.deliver(bridgeMessage("/start", 42));
  socket.close(1006);
  await waitFor(() => last(states)?.state === "bridge-gone");
  // The connection opens a new WebSocket a second after the close.
  await waitFor(() => FakeWebSocket.last !== socket);
  const next = FakeWebSocket.last!;
  t.after(() => next.close(4002));
  await waitFor(() => last(states)?.state === "connecting");
  next.deliver(bridgeMessage("/start", 42));
  assert.deepEqual(last(states), { state: "starting" });
});

test("/stop gives stopped with its reason and fails the waiting requests, and a new pid starts again", async (t) => {
  const { connection, socket, states } = await ready(t, 42);
  const waiting = connection.ready()!.request("roots");
  socket.deliver(bridgeMessage("/stop", "exited with code 0"));
  assert.deepEqual(last(states), { state: "stopped", reason: "exited with code 0" });
  await assert.rejects(waiting, (error) => error instanceof RpcError && error.code === NOT_CONNECTED && error.message === "sclang stopped: exited with code 0");
  assert.equal(connection.ready(), undefined);
  socket.deliver(bridgeMessage("/start", 43));
  assert.deepEqual(last(states), { state: "starting" });
  await answerHello(socket, 43);
  await waitFor(() => last(states)?.state === "ready");
  assert.equal((last(states) as { info: { pid: number } }).info.pid, 43);
});

test("start and stop send their orders, and a /start of the pid of now changes nothing", async (t) => {
  const { connection, socket, states } = await ready(t, 42);
  connection.stop();
  connection.start();
  assert.deepEqual(orders(socket), ["/stop", "/start"]);
  const count = states.length;
  socket.deliver(bridgeMessage("/start", 42));
  assert.equal(states.length, count);
  assert.ok(connection.ready());
});

test("unreachable keeps the status starting, and makes the status ready sclang-gone", async (t) => {
  const { socket, states } = await connected(t);
  const unreachable = bridgeMessage("/rpc", line({ jsonrpc: "2.0", method: "unreachable", params: { message: "no sclang listens" } }));
  socket.deliver(bridgeMessage("/start", 42));
  socket.deliver(unreachable);
  assert.deepEqual(last(states), { state: "starting" });
  // unreachable failed the first hello: the page says hello again a second later.
  await answerHello(socket, 42);
  await answerHello(socket, 42);
  await waitFor(() => last(states)?.state === "ready");
  socket.deliver(unreachable);
  assert.deepEqual(last(states), { state: "sclang-gone" });
});
