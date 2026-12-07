import assert from "node:assert/strict";
import dgram from "node:dgram";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { connectSclang } from "sclang-rpc";
import { WebSocket, WebSocketServer } from "ws";
import { bridgeMessage, decodeRequest } from "../../sclang-rpc/test/unit/fakes.ts";
import { startBridge } from "../src/bridge.ts";
import { fakeSclang, freeUdpPort, sleep, waitFor } from "./helpers.ts";

/** A fake sclang on `port`, which answers every request with the Info of hello. */
async function sclangAnswering(port: number): Promise<dgram.Socket> {
  const socket = dgram.createSocket("udp4");
  socket.on("message", (frame, from) => {
    const { message } = decodeRequest(frame);
    const info = { protocol: 7, version: "3.14.1", ide: "none", langPort: port, pid: 1, transport: "udp", methods: [] };
    socket.send(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: info })}\n`, from.port, from.address);
  });
  await new Promise<void>((resolve) => socket.bind(port, "127.0.0.1", resolve));
  return socket;
}

test("a page that connects starts sclang, and says hello until sclang answers", async (t) => {
  const port = await freeUdpPort();
  const sclangPath = fakeSclang(t, "exec cat > /dev/null");
  const bridge = await startBridge({ sclang: { host: "127.0.0.1", port }, sclangPath, echo: false, port: 0 });
  t.after(() => bridge.close());
  const connection = connectSclang({ url: `ws://127.0.0.1:${bridge.port}` });
  const states: string[] = [];
  connection.onStatus((status) => states.push(status.state));
  let sclang: dgram.Socket | undefined;
  try {
    assert.ok(await waitFor(() => states.at(-1) === "starting"), states.join(" "));
    // The fake binds no UDP port, so hello fails until the test binds it.
    await sleep(1500);
    assert.equal(states.at(-1), "starting", states.join(" "));
    sclang = await sclangAnswering(port);
    assert.ok(await waitFor(() => states.at(-1) === "ready"), states.join(" "));
  } finally {
    // A connection has no close: it stops only when another client takes the bridge, which closes it with 4002.
    const other = new WebSocket(`ws://127.0.0.1:${bridge.port}/`);
    await once(other, "open");
    await waitFor(() => states.at(-1) === "replaced");
    other.close();
    sclang?.close();
  }
});

test("a listener of onStdio hears the output of each WebSocket of the connection", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  let opened = 0;
  server.on("connection", (socket) => {
    opened += 1;
    const chunk = { ring: 1, stream: "out", seq: opened, text: `open ${opened}\n` };
    socket.send(bridgeMessage("/stdio", new TextEncoder().encode(`${JSON.stringify(chunk)}\n`)));
    // The first WebSocket closes, so the connection opens another one, which ends the connection with 4002.
    socket.close(opened === 1 ? 1000 : 4002);
  });
  const connection = connectSclang({ url: `ws://127.0.0.1:${port}` });
  const texts: string[] = [];
  const remove = connection.onStdio((chunk) => texts.push(chunk.text));
  const states: string[] = [];
  connection.onStatus((status) => states.push(status.state));
  try {
    assert.ok(await waitFor(() => states.at(-1) === "replaced"), states.join(" "));
    assert.deepEqual(texts, ["open 1\n", "open 2\n"]);
  } finally {
    remove();
    server.close();
  }
});
