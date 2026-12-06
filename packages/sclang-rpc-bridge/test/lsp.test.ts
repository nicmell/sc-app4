// The channel of the language server in the Node bridge, with a fake sclang over TCP: the cases of the tests of
// src-tauri/src/lsp.rs.
import assert from "node:assert/strict";
import { once } from "node:events";
import http, { type IncomingMessage } from "node:http";
import net, { createServer } from "node:net";
import { test, type TestContext } from "node:test";
import { CLOSE_REPLACED } from "sclang-rpc";
import { WebSocket } from "ws";
import { startBridge, type Bridge, type BridgeEvent } from "../src/bridge.ts";
import { CLOSE_GONE, ContentLengthDecoder, MAX_BODY, MAX_HEADER, oscLspMessage } from "../src/lsp.ts";
import { sleep, waitFor } from "./helpers.ts";

const WAIT = 5_000;

/** A bridge with the channel, on free ports. sclang is a UDP port where nothing listens. */
async function started(t: TestContext): Promise<Bridge> {
  const bridge = await startBridge({ sclang: { host: "127.0.0.1", port: 57999 }, rpcPort: 0, lsp: { port: 0 } });
  t.after(() => bridge.close());
  return bridge;
}

/** `json` as the LanguageServer quark writes it: a header, then the JSON with a newline. */
function framed(json: string): Buffer {
  return Buffer.from(`Content-Length: ${Buffer.byteLength(json) + 1}\r\n\r\n${json}\n`);
}

/** A fake sclang that dials the channel. */
async function sclang(bridge: Bridge) {
  const socket = net.connect(bridge.lspPort!, "127.0.0.1");
  await once(socket, "connect");
  let buffer = Buffer.alloc(0);
  let ended = false;
  socket.on("data", (chunk) => (buffer = Buffer.concat([buffer, chunk])));
  socket.on("close", () => (ended = true));
  socket.on("error", () => {});
  return {
    socket,
    /** Whether the bridge closed the connection. */
    ended: () => waitFor(() => ended, WAIT),
    /** The message in the next packet that the bridge sends, which must be `/lsp ,b`. */
    async packet(): Promise<string> {
      assert.ok(await waitFor(() => buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0), WAIT), "no packet");
      const size = buffer.readUInt32BE(0);
      const packet = buffer.subarray(4, 4 + size);
      buffer = buffer.subarray(4 + size);
      assert.equal(packet.subarray(0, 12).toString("latin1"), "/lsp\0\0\0\0,b\0\0");
      return packet.subarray(16, 16 + packet.readUInt32BE(12)).toString();
    },
  };
}

/** A client of /lsp, with the texts it got and its close code. */
async function client(bridge: Bridge) {
  const ws = new WebSocket(`ws://127.0.0.1:${bridge.rpcPort}/lsp`);
  const texts: string[] = [];
  let code: number | undefined;
  ws.on("message", (data: Buffer, binary: boolean) => texts.push(binary ? "(binary)" : data.toString()));
  ws.on("close", (closeCode: number) => (code = closeCode));
  await once(ws, "open");
  return {
    ws,
    async text(index: number): Promise<string> {
      assert.ok(await waitFor(() => texts.length > index, WAIT), `no text ${index}`);
      return texts[index];
    },
    async closeCode(): Promise<number> {
      assert.ok(await waitFor(() => code !== undefined, WAIT), "the client stays open");
      return code!;
    },
  };
}

function events(bridge: Bridge): BridgeEvent["kind"][] {
  const kinds: BridgeEvent["kind"][] = [];
  bridge.onEvent((event) => kinds.push(event.kind));
  return kinds;
}

/** The status of a request to `path` of the bridge, with or without the headers of an upgrade. */
async function status(bridge: Bridge, path: string, upgrade: boolean): Promise<number | undefined> {
  const headers = upgrade ? { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" } : {};
  const request = http.get({ host: "127.0.0.1", port: bridge.rpcPort, path, headers });
  const [response] = (await once(request, "response")) as [IncomingMessage];
  response.resume();
  return response.statusCode;
}

test("a message for sclang is an OSC message with a blob, after its length", () => {
  assert.deepEqual(oscLspMessage(Buffer.from("{}")), Buffer.from("\0\0\0\x14/lsp\0\0\0\0,b\0\0\0\0\0\x02{}\0\0", "latin1"));
});

test("the decoder cuts the stream at each Content-Length, and refuses what is not valid", () => {
  const decoder = new ContentLengthDecoder();
  const stream = Buffer.concat([framed('{"id":1}'), framed('{"id":2}')]);
  assert.deepEqual(decoder.push(stream.subarray(0, 10)), []);
  assert.deepEqual(decoder.push(stream.subarray(10)).map((body) => Buffer.from(body).toString()), ['{"id":1}\n', '{"id":2}\n']);
  assert.throws(() => new ContentLengthDecoder().push(Buffer.from("Content-Type: x\r\n\r\n{}")), /a header without Content-Length/);
  assert.throws(() => new ContentLengthDecoder().push(Buffer.from(`Content-Length: ${MAX_BODY + 1}\r\n\r\n`)), /over the limit/);
  const long = new ContentLengthDecoder();
  assert.deepEqual(long.push(Buffer.alloc(MAX_HEADER, "a")), []);
  assert.throws(() => long.push(Buffer.alloc(5, "a")), /a header longer than 1024 bytes/);
});

test("the messages pass both ways", async (t) => {
  const bridge = await started(t);
  const kinds = events(bridge);
  const fake = await sclang(bridge);
  const page = await client(bridge);
  page.ws.send('{"id":1,"method":"textDocument/hover"}');
  assert.equal(await fake.packet(), '{"id":1,"method":"textDocument/hover"}');
  fake.socket.write(Buffer.concat([framed('{"id":1}'), framed('{"method":"x"}')]));
  assert.equal(await page.text(0), '{"id":1}\n');
  assert.equal(await page.text(1), '{"method":"x"}\n');
  const split = framed('{"id":2}');
  for (let at = 0; at < split.length; at += 5) {
    fake.socket.write(split.subarray(at, at + 5));
    await sleep(5);
  }
  assert.equal(await page.text(2), '{"id":2}\n');
  assert.deepEqual(kinds, ["lsp-connected"]);
});

test("a message of 100 KB passes whole both ways", async (t) => {
  const bridge = await started(t);
  const fake = await sclang(bridge);
  const page = await client(bridge);
  const large = JSON.stringify({ text: "a".repeat(100_000) });
  page.ws.send(large);
  assert.equal(await fake.packet(), large);
  fake.socket.write(framed(large));
  assert.equal(await page.text(0), `${large}\n`);
});

test("the messages before sclang connects wait in order", async (t) => {
  const bridge = await started(t);
  const page = await client(bridge);
  for (const id of [1, 2, 3]) page.ws.send(`{"id":${id}}`);
  await sleep(100);
  const fake = await sclang(bridge);
  for (const id of [1, 2, 3]) assert.equal(await fake.packet(), `{"id":${id}}`);
});

test("a new client replaces the old one, which is closed with 4002, and the old one sends nothing more", async (t) => {
  const bridge = await started(t);
  const fake = await sclang(bridge);
  const first = await client(bridge);
  const second = await client(bridge);
  first.ws.send('{"id":"stale"}');
  second.ws.send('{"id":"fresh"}');
  assert.equal(await fake.packet(), '{"id":"fresh"}');
  assert.equal(await first.closeCode(), CLOSE_REPLACED);
  fake.socket.write(framed('{"id":1}'));
  assert.equal(await second.text(0), '{"id":1}\n');
});

test("a second connection is closed while sclang is connected, and sclang keeps the channel", async (t) => {
  const bridge = await started(t);
  const kinds = events(bridge);
  const one = await sclang(bridge);
  const page = await client(bridge);
  page.ws.send('{"id":1}');
  assert.equal(await one.packet(), '{"id":1}');
  const stray = await sclang(bridge);
  assert.ok(await stray.ended(), "the bridge kept the second connection");
  page.ws.send('{"id":2}');
  assert.equal(await one.packet(), '{"id":2}');
  one.socket.write(framed('{"id":2}'));
  assert.equal(await page.text(0), '{"id":2}\n');
  one.socket.destroy();
  assert.equal(await page.closeCode(), CLOSE_GONE);
  const two = await sclang(bridge);
  const next = await client(bridge);
  next.ws.send('{"id":3}');
  assert.equal(await two.packet(), '{"id":3}');
  assert.deepEqual(kinds, ["lsp-connected", "lsp-refused", "lsp-closed", "lsp-connected"]);
});

test("the end of the connection of sclang closes the client with 1011", async (t) => {
  const bridge = await started(t);
  const fake = await sclang(bridge);
  const page = await client(bridge);
  // The client connects before the end, so the bridge has the connection of sclang already.
  await sleep(50);
  fake.socket.destroy();
  assert.equal(await page.closeCode(), CLOSE_GONE);
});

test("without the channel, /lsp answers 404, and the WebSocket of the RPC still works", async (t) => {
  const bridge = await startBridge({ sclang: { host: "127.0.0.1", port: 57999 }, rpcPort: 0 });
  t.after(() => bridge.close());
  assert.equal(bridge.lspPort, undefined);
  assert.equal(await status(bridge, "/lsp", true), 404);
  assert.equal(await status(bridge, "/lsp", false), 404);
  const rpc = new WebSocket(`ws://127.0.0.1:${bridge.rpcPort}/`);
  await once(rpc, "open");
  rpc.close();
  const withChannel = await started(t);
  assert.equal(await status(withChannel, "/lsp", false), 426);
});

test("on a busy port, the channel stays off, and the bridge runs", async (t) => {
  const holder = createServer().listen(0, "127.0.0.1");
  await once(holder, "listening");
  t.after(() => holder.close());
  const port = (holder.address() as { port: number }).port;
  const bridge = await startBridge({ sclang: { host: "127.0.0.1", port: 57999 }, rpcPort: 0, lsp: { port } });
  t.after(() => bridge.close());
  assert.equal(bridge.lspPort, undefined);
  assert.match(bridge.lspError ?? "", /EADDRINUSE/);
  assert.equal(await status(bridge, "/lsp", true), 404);
});
