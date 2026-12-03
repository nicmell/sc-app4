import type { Socket } from "node:net";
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
