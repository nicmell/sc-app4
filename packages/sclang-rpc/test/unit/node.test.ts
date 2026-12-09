import assert from "node:assert/strict";
import dgram from "node:dgram";
import { test } from "node:test";

import { decodeOsc } from "../../src/codec.ts";
import { connectUdp, udpTransport } from "../../src/node.ts";

import type { Transport } from "../../src/transport.ts";

/** The next message of the UDP socket `socket`, and its sender. */
async function nextUdpMessage(
  socket: dgram.Socket,
): Promise<[message: Buffer, from: dgram.RemoteInfo]> {
  return await new Promise((resolve) => {
    socket.once("message", (message, from) => {
      resolve([message, from]);
    });
  });
}

async function nextDatagram(transport: Transport): Promise<Uint8Array> {
  return await new Promise((resolve) => {
    const stop = transport.onData((datagram) => {
      stop();
      resolve(datagram);
    });
  });
}

test("the UDP transport carries datagrams, and a closed port arrives as unreachable", async (t) => {
  const sclang = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => {
    sclang.bind(0, "127.0.0.1", resolve);
  });
  // The test closes this socket itself, and a second close throws.
  let sclangOpen = true;
  t.after(() => {
    if (sclangOpen) {
      sclang.close();
    }
  });
  const { port } = sclang.address();
  const transport = udpTransport(await connectUdp("127.0.0.1", port));
  t.after(() => {
    transport.close();
  });

  transport.send(new TextEncoder().encode("to sclang"));
  const [request, from] = await nextUdpMessage(sclang);
  assert.equal(request.toString(), "to sclang");
  const reply = nextDatagram(transport);
  sclang.send("from sclang\n", from.port, from.address);
  assert.equal(new TextDecoder().decode(await reply), "from sclang\n");

  await new Promise<void>((resolve) => {
    sclang.close(resolve);
  });
  sclangOpen = false;
  const unreachable = nextDatagram(transport);
  transport.send(new TextEncoder().encode("to nobody"));
  const decoded = decodeOsc(await unreachable);
  assert.ok(decoded, "not an OSC message");
  const [text] = decoded.args;
  assert.equal(decoded.address, "/rpc");
  assert.ok(typeof text === "string", "no JSON in the message");
  assert.deepEqual(JSON.parse(text), {
    jsonrpc: "2.0",
    method: "unreachable",
    params: { message: `no sclang listens at 127.0.0.1:${port}` },
  });

  const closed = new Promise((resolve) => {
    transport.onClose(resolve);
  });
  transport.close();
  assert.deepEqual(await closed, { reason: "the UDP socket closed" });
  assert.ok(transport.closed);
  assert.throws(() => {
    transport.send(new Uint8Array(1));
  });
});

test("connectUdp rejects on an address that its socket cannot connect to", async () => {
  // The socket is IPv4, and ::1 is an IPv6 address.
  await assert.rejects(connectUdp("::1", 57_120), { code: "EINVAL" });
});
