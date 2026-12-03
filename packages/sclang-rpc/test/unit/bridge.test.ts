import assert from "node:assert/strict";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import net from "node:net";
import { test } from "node:test";
import { WebSocket } from "ws";
import { originAllowed, startBridge, type Bridge, type BridgeEvent } from "../../bridge/bridge.ts";
import { CLOSE_REPLACED, CLOSE_SCLANG_GONE } from "../../src/transport.ts";

const TOKEN = "f00d";

function started(): Promise<Bridge> {
  return startBridge({ sclang: { host: "127.0.0.1", port: 0 }, wsPort: 0, token: TOKEN });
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

/** A fake sclang that the bridge has accepted. */
async function sclangOf(bridge: Bridge): Promise<net.Socket> {
  const connected = nextEvent(bridge, "sclang-connected");
  const socket = net.connect(bridge.sclangPort, "127.0.0.1");
  await connected;
  return socket;
}

function client(bridge: Bridge, options: { token?: string; origin?: string } = {}): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${bridge.wsPort}/?token=${options.token ?? TOKEN}`, { origin: options.origin });
}

async function opened(ws: WebSocket): Promise<WebSocket> {
  await once(ws, "open");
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

test("the bridge passes bytes both ways", async () => {
  const bridge = await started();
  const sclang = await sclangOf(bridge);
  const ws = await opened(client(bridge));
  ws.send(Buffer.from("to sclang"));
  const [chunk] = await once(sclang, "data");
  assert.equal(chunk.toString(), "to sclang");
  sclang.write("from sclang\n");
  const [data, binary] = await once(ws, "message");
  assert.deepEqual([data.toString(), binary], ["from sclang\n", true]);
  ws.close();
  sclang.destroy();
  await bridge.close();
});

test("a wrong token or a foreign origin gets 403, the app and local pages get in", async () => {
  const bridge = await started();
  const sclang = await sclangOf(bridge);
  assert.equal(await rejection(client(bridge, { token: "beef" })), 403);
  assert.equal(await rejection(client(bridge, { origin: "https://evil.example" })), 403);
  for (const origin of [undefined, "tauri://localhost", "http://tauri.localhost", "http://localhost:1420", "http://127.0.0.1:5173"]) {
    const ws = await opened(client(bridge, { origin }));
    ws.close();
    await once(ws, "close");
  }
  for (const origin of ["null", "file://", "tauri://evil", "http://localhost.evil.example", "http://192.168.1.10:1420"]) {
    assert.equal(originAllowed(origin), false, origin);
  }
  sclang.destroy();
  await bridge.close();
});

test("a client is closed with 4001 while sclang is not connected", async () => {
  const bridge = await started();
  assert.equal(await closeCode(client(bridge)), CLOSE_SCLANG_GONE);
  const sclang = await sclangOf(bridge);
  const ws = await opened(client(bridge));
  const closed = closeCode(ws);
  sclang.destroy();
  assert.equal(await closed, CLOSE_SCLANG_GONE);
  await bridge.close();
});

test("a new client replaces the old one, which is closed with 4002", async () => {
  const bridge = await started();
  const sclang = await sclangOf(bridge);
  const first = await opened(client(bridge));
  const firstClosed = closeCode(first);
  const second = await opened(client(bridge));
  assert.equal(await firstClosed, CLOSE_REPLACED);
  sclang.write("x");
  const [data] = await once(second, "message");
  assert.equal(data.toString(), "x");
  second.close();
  sclang.destroy();
  await bridge.close();
});

test("a new connection of sclang replaces the old one and closes the client with 4001", async () => {
  const bridge = await started();
  const old = await sclangOf(bridge);
  const oldClosed = once(old, "close");
  const ws = await opened(client(bridge));
  const clientClosed = closeCode(ws);
  const fresh = await sclangOf(bridge);
  await oldClosed;
  assert.equal(await clientClosed, CLOSE_SCLANG_GONE);
  const next = await opened(client(bridge));
  fresh.write("y");
  const [data] = await once(next, "message");
  assert.equal(data.toString(), "y");
  next.close();
  fresh.destroy();
  await bridge.close();
});
