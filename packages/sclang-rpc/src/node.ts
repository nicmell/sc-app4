import dgram from "node:dgram";

import { unreachableMessage } from "./codec.ts";
import { Listeners } from "./listeners.ts";

import type { CloseInfo, Transport } from "./transport.ts";

export * from "./index.ts";

// With the default buffers of macOS, a datagram stops at 9,216 bytes, and a busy Node lost 7 of
// 20 datagrams of 60,000 bytes. With these buffers, a datagram reaches the 65,507 bytes of IPv4,
// and the busy Node lost none.
const SEND_BUFFER = 65_536;
const RECEIVE_BUFFER = 4 * 1024 * 1024;

/**
 * A UDP socket connected to `host`:`port`, with the buffers above. Rejects when the host does not
 * resolve, or when the socket cannot connect to it.
 */
export async function connectUdp(
  host: string,
  port: number,
): Promise<dgram.Socket> {
  const socket = dgram.createSocket({
    type: "udp4",
    sendBufferSize: SEND_BUFFER,
    recvBufferSize: RECEIVE_BUFFER,
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      // A lookup or a connect that fails comes here, with no error event. @types/node omits the argument.
      socket.connect(port, host, (error?: Error) => {
        socket.off("error", reject);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  } catch (error) {
    socket.close();
    throw error;
  }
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
  socket.on("message", (datagram: Buffer) => {
    data.emit(datagram);
  });
  socket.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "ECONNREFUSED") {
      data.emit(unreachableMessage(`no sclang listens at ${address}:${port}`));
    }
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
      if (closing) {
        throw new Error("the UDP socket is closed");
      }
      socket.send(bytes);
    },
    onData: (listener) => data.add(listener),
    onClose: (listener) => closes.add(listener),
    close() {
      if (closing) {
        return;
      }
      closing = true;
      socket.close();
    },
  };
}
