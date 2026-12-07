import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { encodeRequest } from "../../src/codec.ts";
import { websocketTransport, type BridgeTransport, type CloseInfo, type StdioChunk } from "../../src/transport.ts";
import { bridgeMessage, decodeBlobMessage, FakeWebSocket } from "./fakes.ts";

const encoder = new TextEncoder();

/** A transport over a FakeWebSocket, which replaces the WebSocket of Node until the end of `t`. */
async function opened(t: TestContext): Promise<{ transport: BridgeTransport; socket: FakeWebSocket }> {
  FakeWebSocket.install(t);
  const transport = await websocketTransport("ws://bridge");
  assert.ok(FakeWebSocket.last);
  return { transport, socket: FakeWebSocket.last };
}

test("each message of the bridge reaches the listeners of its address", async (t) => {
  const { transport, socket } = await opened(t);
  const got: unknown[] = [];
  transport.onData((chunk) => got.push(["rpc", new TextDecoder().decode(chunk)]));
  transport.onStdio((chunk: StdioChunk) => got.push(["stdio", chunk]));
  transport.onLsp((json) => got.push(["lsp", json]));
  transport.onLspClosed(() => got.push(["lsp-closed"]));
  transport.onStart((pid) => got.push(["start", pid]));
  transport.onStop((reason) => got.push(["stop", reason]));
  const chunks = [
    { ring: 1, stream: "out", seq: 7, text: "-> 3\n" },
    { ring: 1, stream: "err", seq: 8, text: "é\n" },
  ];
  socket.deliver(bridgeMessage("/rpc", encoder.encode('{"id":"1","result":3}\n')));
  socket.deliver(bridgeMessage("/stdio", encoder.encode(`${chunks.map((chunk) => JSON.stringify(chunk)).join("\n")}\nnot json\n`)));
  socket.deliver(bridgeMessage("/lsp", encoder.encode('{"id":1,"result":"é"}\n')));
  socket.deliver(bridgeMessage("/lsp/closed"));
  socket.deliver(bridgeMessage("/start", 4242));
  socket.deliver(bridgeMessage("/stop", "exited with code 0"));
  socket.deliver(bridgeMessage("/elsewhere", encoder.encode("x")));
  socket.deliver(encoder.encode("not osc"));
  socket.deliver("a text message");
  assert.deepEqual(got, [
    ["rpc", '{"id":"1","result":3}\n'],
    ["stdio", chunks[0]],
    ["stdio", chunks[1]],
    ["lsp", '{"id":1,"result":"é"}\n'],
    ["lsp-closed"],
    ["start", 4242],
    ["stop", "exited with code 0"],
  ]);
});

test("a request goes as it is, stdin and the language server go in their messages, and the orders without arguments", async (t) => {
  const { transport, socket } = await opened(t);
  const request = encodeRequest('{"jsonrpc":"2.0","id":"1","method":"hello"}');
  transport.send(request);
  transport.sendStdin(encoder.encode("1 + 2\f"));
  transport.sendLsp('{"id":2}');
  transport.start();
  transport.stop();
  assert.deepEqual(socket.sent[0], request);
  assert.deepEqual(decodeBlobMessage(socket.sent[1]), { address: "/stdio", blob: encoder.encode("1 + 2\f") });
  assert.deepEqual(decodeBlobMessage(socket.sent[2]), { address: "/lsp", blob: encoder.encode('{"id":2}') });
  assert.deepEqual(socket.sent.slice(3), [bridgeMessage("/start"), bridgeMessage("/stop")]);
});

test("a closed transport tells its listeners the code, and sends nothing more", async (t) => {
  const { transport } = await opened(t);
  const closes: CloseInfo[] = [];
  transport.onClose((info) => closes.push(info));
  transport.close();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(closes, [{ code: 1000, reason: "the WebSocket closed with code 1000" }]);
  assert.ok(transport.closed);
  assert.throws(() => transport.sendStdin(encoder.encode("x")), /closed/);
});
