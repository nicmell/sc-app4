import { decodeMessage, encodeLsp, encodeOrder, encodeStdin } from "./codec.ts";

/** The close code of a WebSocket that another client replaced. */
export const CLOSE_REPLACED = 4002;

/** Why a transport closed: the close code of a WebSocket, if there is one, and a reason. */
export interface CloseInfo {
  code?: number;
  reason: string;
}

/** A channel to the quark: requests out, lines of JSON in. */
export interface Transport {
  readonly closed: boolean;
  send(bytes: Uint8Array<ArrayBuffer>): void;
  /** Adds a listener, and returns the function that removes it. */
  onData(listener: (chunk: Uint8Array) => void): () => void;
  /** Adds a listener, and returns the function that removes it. */
  onClose(listener: (info: CloseInfo) => void): () => void;
  close(): void;
}

/** The listeners of one event. */
export class Listeners<T> {
  private readonly listeners = new Set<(value: T) => void>();

  add(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(value: T) {
    for (const listener of [...this.listeners]) listener(value);
  }
}

/** A chunk of the output of sclang, as the bridge numbers it across both streams. */
export interface StdioChunk {
  /** The id of the ring of the bridge. A new bridge has a new ring, whose `seq` starts again at 0. */
  ring: number;
  stream: "out" | "err";
  seq: number;
  text: string;
}

/**
 * The WebSocket to a bridge. As a `Transport`, it carries the RPC: it sends the requests as they are, and `onData` gets
 * the blob of each `/rpc` of the bridge. The other messages of the bridge have their own listeners.
 */
export interface BridgeTransport extends Transport {
  /** Asks the bridge to start sclang, as the message `/start`. While sclang runs, the bridge answers with its pid. */
  start(): void;
  /** Asks the bridge to stop sclang, as the message `/stop`. */
  stop(): void;
  /** Adds a listener of the pid of each `/start` of the bridge, and returns the function that removes it. */
  onStart(listener: (pid: number) => void): () => void;
  /** Adds a listener of the reason of each `/stop` of the bridge, and returns the function that removes it. */
  onStop(listener: (reason: string) => void): () => void;
  /** Writes `bytes` to the stdin of sclang, as the message `/stdio`. */
  sendStdin(bytes: Uint8Array): void;
  /** Sends one LSP message to the language server, as the message `/lsp`. */
  sendLsp(json: string): void;
  /** Adds a listener of the chunks of the output of sclang, and returns the function that removes it. */
  onStdio(listener: (chunk: StdioChunk) => void): () => void;
  /** Adds a listener of the messages of the language server, and returns the function that removes it. */
  onLsp(listener: (json: string) => void): () => void;
  /** Adds a listener of the end of the connection of the language server, as at a recompile. */
  onLspClosed(listener: () => void): () => void;
}

const decoder = new TextDecoder();

/** Opens a WebSocket to a bridge, and resolves once it is open. */
export function websocketTransport(url: string): Promise<BridgeTransport> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    const data = new Listeners<Uint8Array>();
    const closes = new Listeners<CloseInfo>();
    const stdio = new Listeners<StdioChunk>();
    const lsp = new Listeners<string>();
    const lspClosed = new Listeners<void>();
    const starts = new Listeners<number>();
    const stops = new Listeners<string>();
    let opened = false;
    let closed = false;
    const send = (bytes: Uint8Array<ArrayBuffer>) => {
      if (closed) throw new Error("the WebSocket is closed");
      socket.send(bytes);
    };
    const transport: BridgeTransport = {
      get closed() {
        return closed;
      },
      send,
      start: () => send(encodeOrder("/start")),
      stop: () => send(encodeOrder("/stop")),
      onStart: (listener) => starts.add(listener),
      onStop: (listener) => stops.add(listener),
      sendStdin: (bytes) => send(encodeStdin(bytes)),
      sendLsp: (json) => send(encodeLsp(json)),
      onData: (listener) => data.add(listener),
      onClose: (listener) => closes.add(listener),
      onStdio: (listener) => stdio.add(listener),
      onLsp: (listener) => lsp.add(listener),
      onLspClosed: (listener) => lspClosed.add(listener),
      close: () => socket.close(1000),
    };
    socket.onopen = () => {
      opened = true;
      resolve(transport);
    };
    socket.onmessage = (event) => {
      if (typeof event.data === "string") return;
      const message = decodeMessage(new Uint8Array(event.data));
      const [blob] = message?.args ?? [];
      switch (message?.address) {
        case "/start":
          if (typeof blob === "number") starts.emit(blob);
          break;
        case "/stop":
          if (typeof blob === "string") stops.emit(blob);
          break;
        case "/rpc":
          if (blob instanceof Uint8Array) data.emit(blob);
          break;
        case "/stdio":
          if (blob instanceof Uint8Array) for (const chunk of stdioChunks(blob)) stdio.emit(chunk);
          break;
        case "/lsp":
          if (blob instanceof Uint8Array) lsp.emit(decoder.decode(blob));
          break;
        case "/lsp/closed":
          lspClosed.emit();
          break;
      }
    };
    socket.onclose = (event) => {
      closed = true;
      const info = { code: event.code, reason: event.reason || `the WebSocket closed with code ${event.code}` };
      if (opened) closes.emit(info);
      else reject(Object.assign(new Error(`cannot open ${url}: ${info.reason}`), { code: event.code }));
    };
  });
}

/** The chunks of the lines of a `/stdio` of the bridge, one line of JSON per chunk. A line that is not JSON goes. */
function stdioChunks(lines: Uint8Array): StdioChunk[] {
  return decoder
    .decode(lines)
    .split("\n")
    .flatMap((line) => {
      try {
        return line === "" ? [] : [JSON.parse(line) as StdioChunk];
      } catch {
        return [];
      }
    });
}
