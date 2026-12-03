import assert from "node:assert/strict";
import { once } from "node:events";
import net from "node:net";
import { test } from "node:test";
import { tcpTransport } from "../../src/node.ts";

test("the TCP transport carries bytes both ways and reports the close", async () => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as net.AddressInfo;
  const sclang = net.connect(port, "127.0.0.1");
  const [socket] = (await once(server, "connection")) as [net.Socket];
  const transport = tcpTransport(socket);

  const received: string[] = [];
  transport.onData((chunk) => received.push(new TextDecoder().decode(chunk)));
  sclang.write("from sclang\n");
  transport.send(new TextEncoder().encode("to sclang"));
  const [chunk] = (await once(sclang, "data")) as [Buffer];
  assert.equal(chunk.toString(), "to sclang");

  const closed = new Promise((resolve) => transport.onClose(resolve));
  sclang.end();
  assert.deepEqual(await closed, { reason: "the TCP connection closed" });
  assert.deepEqual(received.join(""), "from sclang\n");
  assert.ok(transport.closed);
  assert.throws(() => transport.send(new Uint8Array(1)));
  server.close();
});
