import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import dgram from "node:dgram";
import { once } from "node:events";
import http from "node:http";
import { test } from "node:test";

import { CLOSE_REPLACED } from "sclang-rpc";
import { WebSocket } from "ws";

import { decodeOsc } from "../../../sclang-rpc/src/codec.ts";
import { startBridge } from "../../src/bridge/bridge.ts";

import type { Bridge, BridgeEvent } from "../../src/bridge/bridge.ts";
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";

/** A fake sclang: a UDP socket that can send datagrams of 64 KB. */
async function fakeSclang(): Promise<dgram.Socket> {
  const socket = dgram.createSocket({ type: "udp4", sendBufferSize: 65_536 });
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return socket;
}

function started(sclangPort: number): Promise<Bridge> {
  return startBridge({
    sclang: { host: "127.0.0.1", port: sclangPort },
    wsPort: 0,
  });
}

function nextEvent(
  bridge: Bridge,
  kind: BridgeEvent["kind"],
): Promise<BridgeEvent> {
  return new Promise((resolve) => {
    const remove = bridge.onEvent((event) => {
      if (event.kind !== kind) {
        return;
      }
      remove();
      resolve(event);
    });
  });
}

function client(bridge: Bridge): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${bridge.wsPort}/`);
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
  const [request, from] = (await once(sclang, "message")) as [
    Buffer,
    dgram.RemoteInfo,
  ];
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
  const [request, from] = (await once(sclang, "message")) as [
    Buffer,
    dgram.RemoteInfo,
  ];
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
  const { address, args } = decodeOsc(new Uint8Array(await message(ws)))!;
  assert.equal(address, "/rpc");
  assert.deepEqual(JSON.parse(args[0] as string), {
    jsonrpc: "2.0",
    method: "unreachable",
    params: { message: `no sclang listens at 127.0.0.1:${port}` },
  });
  await unreachable;
  ws.close();
  await bridge.close();
});

test("plain HTTP gets 426", async () => {
  const bridge = await started(57_999);
  const [response] = (await once(
    http.get(`http://127.0.0.1:${bridge.wsPort}/`),
    "response",
  )) as [IncomingMessage];
  assert.equal(response.statusCode, 426);
  response.resume();
  await bridge.close();
});

test("a host of sclang without an IPv4 address stops the start", async () => {
  await assert.rejects(
    startBridge({ sclang: { host: "::1", port: 57_120 }, wsPort: 0 }),
    { message: "::1 has no IPv4 address" },
  );
});

test("a client whose UDP socket does not open, here on port 0, gets 1011, and the bridge goes on", async () => {
  const bridge = await started(0);
  try {
    const [code, reason] = (await once(client(bridge), "close")) as [
      number,
      Buffer,
    ];
    assert.equal(code, 1011);
    assert.match(reason.toString(), /^cannot open a UDP socket: /);
    const [response] = (await once(
      http.get(`http://127.0.0.1:${bridge.wsPort}/`),
      "response",
    )) as [IncomingMessage];
    assert.equal(response.statusCode, 426);
    response.resume();
  } finally {
    await bridge.close();
  }
});

/** The socket of an upgrade made by hand, which can send frames that the client of ws never sends. */
async function rawUpgrade(bridge: Bridge): Promise<Socket> {
  const headers = {
    Connection: "Upgrade",
    Upgrade: "websocket",
    "Sec-WebSocket-Version": "13",
    "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
  };
  const request = http.request({
    host: "127.0.0.1",
    port: bridge.wsPort,
    headers,
  });
  request.end();
  const [, socket] = (await once(request, "upgrade")) as [
    IncomingMessage,
    Socket,
  ];
  socket.resume();
  return socket;
}

test("a frame that ws refuses closes its client, and the bridge goes on, whether the UDP socket opens or not", async () => {
  for (const sclangPort of [57_999, 0]) {
    const bridge = await started(sclangPort);
    try {
      const socket = await rawUpgrade(bridge);
      // A text frame without the mask that a client must set.
      socket.end(Buffer.from([0x81, 0x01, 0x61]));
      await once(socket, "close");
      const [response] = (await once(
        http.get(`http://127.0.0.1:${bridge.wsPort}/`),
        "response",
      )) as [IncomingMessage];
      assert.equal(response.statusCode, 426, `sclang on port ${sclangPort}`);
      response.resume();
    } finally {
      await bridge.close();
    }
  }
});

/** Waits until the process holds no UDP socket, for at most 1 s, and tells whether it got there. */
async function noUdpSocket(): Promise<boolean> {
  for (let index = 0; index < 50; index++) {
    if (!process.getActiveResourcesInfo().includes("UDPWrap")) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

test("an upgrade that ws refuses leaves no UDP socket open", async () => {
  const bridge = await started(57_999);
  try {
    const request = http.get({
      host: "127.0.0.1",
      port: bridge.wsPort,
      headers: { Connection: "Upgrade", Upgrade: "websocket" },
    });
    const [response] = (await once(request, "response")) as [IncomingMessage];
    assert.equal(response.statusCode, 400);
    response.resume();
  } finally {
    await bridge.close();
  }
  assert.ok(await noUdpSocket(), "a UDP socket is still open");
});

test("a new client replaces the old one, which is closed with 4002", async () => {
  const sclang = await fakeSclang();
  const bridge = await started(sclang.address().port);
  const first = await accepted(bridge);
  const firstClosed = closeCode(first);
  const second = await accepted(bridge);
  assert.equal(await firstClosed, CLOSE_REPLACED);
  second.send(Buffer.from("x"));
  const [, from] = (await once(sclang, "message")) as [
    Buffer,
    dgram.RemoteInfo,
  ];
  sclang.send("y\n", from.port, from.address);
  assert.equal((await message(second)).toString(), "y\n");
  second.close();
  sclang.close();
  await bridge.close();
});
