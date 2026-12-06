import assert from "node:assert/strict";
import dgram from "node:dgram";
import { once } from "node:events";
import { test } from "node:test";
import { connectSclang } from "sclang-rpc";
import { WebSocket } from "ws";
import { decodeRequest } from "../../sclang-rpc/test/unit/fakes.ts";
import { startBridge } from "../src/bridge.ts";

/** A UDP port where nothing listens. */
async function freeUdpPort(): Promise<number> {
  const socket = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

/** A fake sclang on `port`, which answers every request with the Info of hello. */
async function sclangAnswering(port: number): Promise<dgram.Socket> {
  const socket = dgram.createSocket("udp4");
  socket.on("message", (frame, from) => {
    const { message } = decodeRequest(frame);
    const info = { protocol: 6, version: "3.14.1", ide: "none", langPort: port, pid: 1, transport: "udp", methods: [] };
    socket.send(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: info })}\n`, from.port, from.address);
  });
  await new Promise<void>((resolve) => socket.bind(port, "127.0.0.1", resolve));
  return socket;
}

/** Waits until `check` holds, for at most `timeout` ms. */
async function waitFor(check: () => boolean, timeout = 10000): Promise<boolean> {
  for (const start = Date.now(); Date.now() - start < timeout; await new Promise((resolve) => setTimeout(resolve, 50))) {
    if (check()) return true;
  }
  return false;
}

test("a page that connects before sclang says hello again until sclang answers", async () => {
  const port = await freeUdpPort();
  const bridge = await startBridge({ sclang: { host: "127.0.0.1", port }, wsPort: 0 });
  const connection = connectSclang({ url: `ws://127.0.0.1:${bridge.wsPort}` });
  const states: string[] = [];
  connection.onStatus((status) => states.push(status.state));
  let sclang: dgram.Socket | undefined;
  try {
    assert.ok(await waitFor(() => states.at(-1) === "sclang-gone"), states.join(" "));
    sclang = await sclangAnswering(port);
    assert.ok(await waitFor(() => states.at(-1) === "ready"), states.join(" "));
  } finally {
    // A connection has no close: it stops only when another client takes the bridge, which closes it with 4002.
    const other = new WebSocket(`ws://127.0.0.1:${bridge.wsPort}/`);
    await once(other, "open");
    await waitFor(() => states.at(-1) === "replaced");
    other.close();
    sclang?.close();
    await bridge.close();
  }
});
