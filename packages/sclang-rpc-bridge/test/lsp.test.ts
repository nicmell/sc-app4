// The channel of the language server through the addon. The tests of crates/bridge/src/lsp.rs own its rules.
import assert from "node:assert/strict";
import { once } from "node:events";
import http, { type IncomingMessage } from "node:http";
import net, { createServer } from "node:net";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { startBridge, type Bridge, type BridgeEvent } from "../src/bridge.ts";
import { waitFor } from "./helpers.ts";

const WAIT = 5_000;

/** A bridge with the channel, on free ports. sclang is a UDP port where nothing listens. */
async function started(t: TestContext): Promise<Bridge> {
  const bridge = await startBridge({ sclang: { host: "127.0.0.1", port: 57999 }, port: 0, lsp: { port: 0 } });
  t.after(() => bridge.close());
  return bridge;
}

/** `json` as the LanguageServer quark writes it: a header, then the JSON with a newline. */
function framed(json: string): Buffer {
  return Buffer.from(`Content-Length: ${Buffer.byteLength(json) + 1}\r\n\r\n${json}\n`);
}

/** A fake sclang that dials the channel, and the message in the first packet that the bridge sends it. */
async function sclang(bridge: Bridge) {
  const socket = net.connect(bridge.lspPort!, "127.0.0.1");
  await once(socket, "connect");
  let buffer = Buffer.alloc(0);
  socket.on("data", (chunk) => (buffer = Buffer.concat([buffer, chunk])));
  socket.on("error", () => {});
  return {
    socket,
    /** The message of the next packet, which must be `/lsp ,b`. */
    async packet(): Promise<string> {
      assert.ok(await waitFor(() => buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0), WAIT), "no packet");
      const packet = buffer.subarray(4, 4 + buffer.readUInt32BE(0));
      assert.equal(packet.subarray(0, 12).toString("latin1"), "/lsp\0\0\0\0,b\0\0");
      return packet.subarray(16, 16 + packet.readUInt32BE(12)).toString();
    },
  };
}

/** The status of an upgrade to `path` of the bridge. */
async function upgradeStatus(bridge: Bridge, path: string): Promise<number | undefined> {
  const headers = { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" };
  const request = http.get({ host: "127.0.0.1", port: bridge.port, path, headers });
  const [response] = (await once(request, "response")) as [IncomingMessage];
  response.resume();
  return response.statusCode;
}

test("the messages pass both ways", async (t) => {
  const bridge = await started(t);
  const kinds: BridgeEvent["kind"][] = [];
  bridge.onEvent((event) => kinds.push(event.kind));
  const fake = await sclang(bridge);
  const page = new WebSocket(`ws://127.0.0.1:${bridge.port}/lsp`);
  await once(page, "open");
  const text = once(page, "message");
  page.send('{"id":1,"method":"textDocument/hover"}');
  assert.equal(await fake.packet(), '{"id":1,"method":"textDocument/hover"}');
  fake.socket.write(framed('{"id":1}'));
  const [data, binary] = (await text) as [Buffer, boolean];
  assert.deepEqual([data.toString(), binary], ['{"id":1}\n', false]);
  assert.deepEqual(kinds, ["lsp-connected"]);
  page.close();
});

test("on a busy port, the channel stays off, and the bridge runs", async (t) => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  t.after(() => holder.close());
  const port = (holder.address() as { port: number }).port;
  const bridge = await startBridge({ sclang: { host: "127.0.0.1", port: 57999 }, port: 0, lsp: { port } });
  t.after(() => bridge.close());
  assert.equal(bridge.lspPort, undefined);
  assert.match(bridge.lspError ?? "", /^listen EADDRINUSE: /);
  assert.equal(await upgradeStatus(bridge, "/lsp"), 404);
});
