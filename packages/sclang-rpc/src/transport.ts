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

/** The listeners of one event. */
export class Listeners<T> {
  private readonly listeners = new Set<(value: T) => void>();

  add(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(value: T) {
    for (const listener of [...this.listeners]) {
      listener(value);
    }
  }
}

/** Opens a WebSocket to a bridge, and resolves once it is open. */
export function websocketTransport(url: string): Promise<Transport> {
  return new Promise((resolve, reject) => {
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
    socket.onmessage = (event) => {
      data.emit(
        typeof event.data === "string"
          ? new TextEncoder().encode(event.data)
          : new Uint8Array(event.data),
      );
    };
    socket.onclose = (event) => {
      closed = true;
      const info = {
        code: event.code,
        reason: event.reason || `the WebSocket closed with code ${event.code}`,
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
