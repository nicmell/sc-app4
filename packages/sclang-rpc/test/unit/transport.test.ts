import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { encodeRequest } from "../../src/codec.ts";
import { websocketTransport, type BridgeTransport, type CloseInfo, type StdioChunk } from "../../src/transport.ts";
import { bridgeMessage, decodeBlobMessage } from "./fakes.ts";

const encoder = new TextEncoder();

/** A WebSocket in memory, which opens at once: it keeps what the transport sends, and the test delivers messages. */
class FakeWebSocket {
  static last: FakeWebSocket | undefined;
  readonly sent: Uint8Array[] = [];
  binaryType = "blob";
  onopen?: () => void;
  onmessage?: (event: { data: ArrayBuffer | string }) => void;
  onclose?: (event: { code: number; reason: string }) => void;

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.last = this;
    queueMicrotask(() => this.onopen?.());
  }

  send(bytes: Uint8Array) {
    this.sent.push(bytes);
  }

  close(code: number) {
    queueMicrotask(() => this.onclose?.({ code, reason: "" }));
  }

  deliver(data: Uint8Array | string) {
    this.onmessage?.({ data: typeof data === "string" ? data : data.slice().buffer });
  }
}

/** A transport over a FakeWebSocket, which replaces the WebSocket of Node until the end of `t`. */
async function opened(t: TestContext): Promise<{ transport: BridgeTransport; socket: FakeWebSocket }> {
  const real = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  t.after(() => {
    globalThis.WebSocket = real;
  });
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
  const chunks = [
    { stream: "out", seq: 7, text: "-> 3\n" },
    { stream: "err", seq: 8, text: "é\n" },
  ];
  socket.deliver(bridgeMessage("/rpc", encoder.encode('{"id":"1","result":3}\n')));
  socket.deliver(bridgeMessage("/stdio", encoder.encode(`${chunks.map((chunk) => JSON.stringify(chunk)).join("\n")}\nnot json\n`)));
  socket.deliver(bridgeMessage("/lsp", encoder.encode('{"id":1,"result":"é"}\n')));
  socket.deliver(bridgeMessage("/lsp/closed"));
  socket.deliver(bridgeMessage("/elsewhere", encoder.encode("x")));
  socket.deliver(encoder.encode("not osc"));
  socket.deliver("a text message");
  assert.deepEqual(got, [
    ["rpc", '{"id":"1","result":3}\n'],
    ["stdio", chunks[0]],
    ["stdio", chunks[1]],
    ["lsp", '{"id":1,"result":"é"}\n'],
    ["lsp-closed"],
  ]);
});

test("a request goes as it is, and stdin and the language server go in their messages", async (t) => {
  const { transport, socket } = await opened(t);
  const request = encodeRequest('{"jsonrpc":"2.0","id":"1","method":"hello"}');
  transport.send(request);
  transport.sendStdin(encoder.encode("1 + 2\f"));
  transport.sendLsp('{"id":2}');
  assert.deepEqual(socket.sent[0], request);
  assert.deepEqual(decodeBlobMessage(socket.sent[1]), { address: "/stdio", blob: encoder.encode("1 + 2\f") });
  assert.deepEqual(decodeBlobMessage(socket.sent[2]), { address: "/lsp", blob: encoder.encode('{"id":2}') });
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
