import assert from "node:assert/strict";
import dgram from "node:dgram";
import { once } from "node:events";
import net from "node:net";
import { test } from "node:test";
import { connectUdp, tcpTransport, udpTransport } from "../../src/node.ts";
import type { Transport } from "../../src/transport.ts";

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

function nextDatagram(transport: Transport): Promise<string> {
  return new Promise((resolve) => {
    const stop = transport.onData((datagram) => {
      stop();
      resolve(new TextDecoder().decode(datagram));
    });
  });
}

test("the UDP transport carries datagrams, and a closed port arrives as unreachable", async () => {
  const sclang = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => sclang.bind(0, "127.0.0.1", resolve));
  const { port } = sclang.address();
  const transport = udpTransport(await connectUdp("127.0.0.1", port));

  transport.send(new TextEncoder().encode("to sclang"));
  const [request, from] = (await once(sclang, "message")) as [Buffer, dgram.RemoteInfo];
  assert.equal(request.toString(), "to sclang");
  const reply = nextDatagram(transport);
  sclang.send("from sclang\n", from.port, from.address);
  assert.equal(await reply, "from sclang\n");

  await new Promise<void>((resolve) => sclang.close(resolve));
  const unreachable = nextDatagram(transport);
  transport.send(new TextEncoder().encode("to nobody"));
  assert.deepEqual(JSON.parse(await unreachable), {
    jsonrpc: "2.0",
    method: "unreachable",
    params: { message: `no sclang listens at 127.0.0.1:${port}` },
  });

  const closed = new Promise((resolve) => transport.onClose(resolve));
  transport.close();
  assert.deepEqual(await closed, { reason: "the UDP socket closed" });
  assert.ok(transport.closed);
  assert.throws(() => transport.send(new Uint8Array(1)));
});
