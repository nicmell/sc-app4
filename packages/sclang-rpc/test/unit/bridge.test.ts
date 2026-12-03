import assert from "node:assert/strict";
import dgram from "node:dgram";
import { once } from "node:events";
import http, { type IncomingMessage } from "node:http";
import { test } from "node:test";
import { WebSocket } from "ws";
import { originAllowed, startBridge, type Bridge, type BridgeEvent } from "../../bridge/bridge.ts";
import { CLOSE_REPLACED } from "../../src/transport.ts";

const TOKEN = "f00d";

/** A fake sclang: a UDP socket that can send datagrams of 64 KB. */
async function fakeSclang(): Promise<dgram.Socket> {
  const socket = dgram.createSocket({ type: "udp4", sendBufferSize: 65_536 });
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return socket;
}

function started(sclangPort: number): Promise<Bridge> {
  return startBridge({ sclang: { host: "127.0.0.1", port: sclangPort }, wsPort: 0, token: TOKEN });
}

function nextEvent(bridge: Bridge, kind: BridgeEvent["kind"]): Promise<BridgeEvent> {
  return new Promise((resolve) => {
    const remove = bridge.onEvent((event) => {
      if (event.kind !== kind) return;
      remove();
      resolve(event);
    });
  });
}

function client(bridge: Bridge, options: { token?: string; origin?: string } = {}): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${bridge.wsPort}/?token=${options.token ?? TOKEN}`, { origin: options.origin });
}

/** A client that the bridge accepted. */
async function accepted(bridge: Bridge): Promise<WebSocket> {
  const connected = nextEvent(bridge, "client-connected");
  const ws = client(bridge);
  await once(ws, "open");
  await connected;
  return ws;
}

async function closeCode(ws: WebSocket): Promise<number> {
  const [code] = await once(ws, "close");
  return code;
}

async function rejection(ws: WebSocket): Promise<number | undefined> {
  const [, response] = (await once(ws, "unexpected-response")) as [unknown, IncomingMessage];
  return response.statusCode;
}

async function message(ws: WebSocket): Promise<Buffer> {
  const [data, binary] = (await once(ws, "message")) as [Buffer, boolean];
  assert.ok(binary, "not a binary message");
  return data;
}

test("the bridge passes datagrams both ways", async () => {
  const sclang = await fakeSclang();
  const bridge = await started(sclang.address().port);
  const ws = await accepted(bridge);
  ws.send(Buffer.from("to sclang"));
  const [request, from] = (await once(sclang, "message")) as [Buffer, dgram.RemoteInfo];
  assert.equal(request.toString(), "to sclang");
  sclang.send("from sclang\n", from.port, from.address);
  assert.equal((await message(ws)).toString(), "from sclang\n");
  ws.close();
  sclang.close();
  await bridge.close();
});

test("a datagram of 65,000 bytes passes whole both ways", async () => {
  const sclang = await fakeSclang();
  const bridge = await started(sclang.address().port);
  const ws = await accepted(bridge);
  ws.send(Buffer.alloc(65_000, 65));
  const [request, from] = (await once(sclang, "message")) as [Buffer, dgram.RemoteInfo];
  assert.equal(request.length, 65_000);
  sclang.send(Buffer.alloc(65_000, 66), from.port, from.address);
  assert.equal((await message(ws)).length, 65_000);
  ws.close();
  sclang.close();
  await bridge.close();
});

test("a port where nothing listens gives unreachable", async () => {
  const closed = await fakeSclang();
  const { port } = closed.address();
  await new Promise<void>((resolve) => closed.close(resolve));
  const bridge = await started(port);
  const ws = await accepted(bridge);
  const unreachable = nextEvent(bridge, "unreachable");
  ws.send(Buffer.from("to nobody"));
  assert.deepEqual(JSON.parse((await message(ws)).toString()), {
    jsonrpc: "2.0",
    method: "unreachable",
    params: { message: `no sclang listens at 127.0.0.1:${port}` },
  });
  await unreachable;
  ws.close();
  await bridge.close();
});

test("a wrong token or a foreign origin gets 403, the app and local pages get in", async () => {
  const bridge = await started(57_999);
  assert.equal(await rejection(client(bridge, { token: "beef" })), 403);
  assert.equal(await rejection(client(bridge, { origin: "https://evil.example" })), 403);
  for (const origin of [undefined, "tauri://localhost", "http://tauri.localhost", "http://localhost:1420", "http://127.0.0.1:5173"]) {
    const ws = client(bridge, { origin });
    await once(ws, "open");
    ws.close();
    await once(ws, "close");
  }
  for (const origin of ["null", "file://", "tauri://evil", "http://localhost.evil.example", "http://192.168.1.10:1420"]) {
    assert.equal(originAllowed(origin), false, origin);
  }
  await bridge.close();
});

test("plain HTTP gets 426", async () => {
  const bridge = await started(57_999);
  const [response] = (await once(http.get(`http://127.0.0.1:${bridge.wsPort}/`), "response")) as [IncomingMessage];
  assert.equal(response.statusCode, 426);
  response.resume();
  await bridge.close();
});

test("a new client replaces the old one, which is closed with 4002", async () => {
  const sclang = await fakeSclang();
  const bridge = await started(sclang.address().port);
  const first = await accepted(bridge);
  const firstClosed = closeCode(first);
  const second = await accepted(bridge);
  assert.equal(await firstClosed, CLOSE_REPLACED);
  second.send(Buffer.from("x"));
  const [, from] = (await once(sclang, "message")) as [Buffer, dgram.RemoteInfo];
  sclang.send("y\n", from.port, from.address);
  assert.equal((await message(second)).toString(), "y\n");
  second.close();
  sclang.close();
  await bridge.close();
});
