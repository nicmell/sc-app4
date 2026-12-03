import dgram from "node:dgram";
import type { Socket } from "node:net";
import { unreachableLine } from "./codec.ts";
import { Listeners, type CloseInfo, type Transport } from "./transport.ts";

export * from "./index.ts";

/** A transport over the TCP connection that sclang opened. */
export function tcpTransport(socket: Socket): Transport {
  const data = new Listeners<Uint8Array>();
  const closes = new Listeners<CloseInfo>();
  let closed = false;
  socket.on("data", (chunk: Buffer) => data.emit(chunk));
  // Without a listener, an error event throws. A close event follows every error.
  socket.on("error", () => {});
  socket.on("close", () => {
    closed = true;
    closes.emit({ reason: "the TCP connection closed" });
  });
  return {
    get closed() {
      return closed;
    },
    send(bytes) {
      if (closed) throw new Error("the TCP connection is closed");
      socket.write(bytes);
    },
    onData: (listener) => data.add(listener),
    onClose: (listener) => closes.add(listener),
    close: () => socket.destroy(),
  };
}

// With the default buffers of macOS, a datagram stops at 9,216 bytes, and a busy Node lost 7 of
// 20 datagrams of 60,000 bytes. With these buffers, as large as those of sclang, it lost none.
const SEND_BUFFER = 65_536;
const RECEIVE_BUFFER = 4 * 1024 * 1024;

/** A UDP socket connected to `host`:`port`, with the buffers of a bridge. */
export async function connectUdp(host: string, port: number): Promise<dgram.Socket> {
  const socket = dgram.createSocket({ type: "udp4", sendBufferSize: SEND_BUFFER, recvBufferSize: RECEIVE_BUFFER });
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.connect(port, host, () => {
      socket.off("error", reject);
      resolve();
    });
  });
  return socket;
}

/**
 * A transport over a UDP socket connected to the language port of sclang. The ECONNREFUSED of a
 * port where nothing listens arrives as the notification `unreachable`.
 */
export function udpTransport(socket: dgram.Socket): Transport {
  const data = new Listeners<Uint8Array>();
  const closes = new Listeners<CloseInfo>();
  const { address, port } = socket.remoteAddress();
  let closing = false;
  let closed = false;
  socket.on("message", (datagram: Buffer) => data.emit(datagram));
  socket.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "ECONNREFUSED") data.emit(unreachableLine(`no sclang listens at ${address}:${port}`));
  });
  socket.on("close", () => {
    closed = true;
    closes.emit({ reason: "the UDP socket closed" });
  });
  return {
    get closed() {
      return closed;
    },
    send(bytes) {
      if (closing) throw new Error("the UDP socket is closed");
      socket.send(bytes);
    },
    onData: (listener) => data.add(listener),
    onClose: (listener) => closes.add(listener),
    close() {
      if (closing) return;
      closing = true;
      socket.close();
    },
  };
}
