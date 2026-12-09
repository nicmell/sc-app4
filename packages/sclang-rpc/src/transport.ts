import { Listeners } from "./listeners.ts";

/** The close code of a WebSocket that another client replaced. */
export const CLOSE_REPLACED = 4002;

/** Why a transport closed: the close code of a WebSocket, if there is one, and a reason. */
export interface CloseInfo {
  code?: number;
  reason: string;
}

/** A channel to the quark: one OSC message per datagram, both ways. */
export interface Transport {
  readonly closed: boolean;
  send: (bytes: Uint8Array<ArrayBuffer>) => void;
  /** Adds a listener, and returns the function that removes it. */
  onData: (listener: (chunk: Uint8Array) => void) => () => void;
  /** Adds a listener, and returns the function that removes it. */
  onClose: (listener: (info: CloseInfo) => void) => () => void;
  close: () => void;
}

/** Opens a WebSocket to a bridge, and resolves once it is open. */
export async function websocketTransport(url: string): Promise<Transport> {
  return await new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    const data = new Listeners<Uint8Array>();
    const closes = new Listeners<CloseInfo>();
    let opened = false;
    let closed = false;
    const transport: Transport = {
      get closed() {
        return closed;
      },
      send(bytes) {
        if (closed) {
          throw new Error("the WebSocket is closed");
        }
        socket.send(bytes);
      },
      onData: (listener) => data.add(listener),
      onClose: (listener) => closes.add(listener),
      close: () => {
        socket.close(1000);
      },
    };
    socket.onopen = () => {
      opened = true;
      resolve(transport);
    };
    socket.onmessage = (event: MessageEvent<unknown>) => {
      const message = event.data;
      if (typeof message === "string") {
        data.emit(new TextEncoder().encode(message));
      } else if (message instanceof ArrayBuffer) {
        data.emit(new Uint8Array(message));
      }
    };
    socket.onclose = (event) => {
      closed = true;
      const info = {
        code: event.code,
        reason:
          event.reason === ""
            ? `the WebSocket closed with code ${event.code}`
            : event.reason,
      };
      if (opened) {
        closes.emit(info);
      } else {
        reject(
          Object.assign(new Error(`cannot open ${url}: ${info.reason}`), {
            code: event.code,
          }),
        );
      }
    };
  });
}
