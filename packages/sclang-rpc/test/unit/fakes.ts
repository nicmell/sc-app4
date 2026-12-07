import { Listeners, type BridgeTransport, type CloseInfo, type StdioChunk, type Transport } from "../../src/transport.ts";

/** Reads an OSC message with the type tags `,b`, as the quark and the Rust bridge do: its address and its blob. */
export function decodeBlobMessage(frame: Uint8Array): { address: string; blob: Uint8Array } {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let at = 0;
  const string = () => {
    const end = frame.indexOf(0, at);
    const text = new TextDecoder().decode(frame.subarray(at, end));
    at = (end + 4) & ~3;
    return text;
  };
  const address = string();
  if (string() !== ",b") throw new Error("not a message with one blob");
  const size = view.getUint32(at);
  return { address, blob: frame.subarray(at + 4, at + 4 + size) };
}

/** Reads a request datagram the way the quark does, and returns its message. */
export function decodeRequest(frame: Uint8Array): { message: Record<string, unknown> } {
  const { address, blob } = decodeBlobMessage(frame);
  if (address !== "/rpc") throw new Error("not a /rpc message");
  return { message: JSON.parse(new TextDecoder().decode(blob)) };
}

/** One NDJSON line with `message`, as the quark sends it. */
export function line(message: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(message)}\n`);
}

/** A transport in memory: it keeps what the client sends, and the test delivers bytes or closes it. */
export class FakeTransport implements Transport {
  /** Every frame that the client sent. */
  readonly frames: Uint8Array[] = [];
  /** The requests among the frames. */
  readonly sent: { message: Record<string, unknown> }[] = [];
  closed = false;
  private readonly data = new Listeners<Uint8Array>();
  private readonly closes = new Listeners<CloseInfo>();

  send(bytes: Uint8Array) {
    if (this.closed) throw new Error("closed");
    this.frames.push(bytes);
    if (decodeBlobMessage(bytes).address === "/rpc") this.sent.push(decodeRequest(bytes));
  }

  onData(listener: (chunk: Uint8Array) => void) {
    return this.data.add(listener);
  }

  onClose(listener: (info: CloseInfo) => void) {
    return this.closes.add(listener);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.closes.emit({ reason: "closed by the test" });
  }

  deliver(bytes: Uint8Array) {
    this.data.emit(bytes);
  }

  /** The message of the last request sent. */
  last(): Record<string, unknown> {
    const request = this.sent.at(-1);
    if (!request) throw new Error("nothing sent");
    return request.message;
  }
}

/**
 * A message of the bridge, as the Rust bridge writes it: the OSC message `address`, with a blob for each Uint8Array, an
 * int32 for each number and a string for each string.
 */
export function bridgeMessage(address: string, ...args: (Uint8Array | number | string)[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const string = (text: string) => {
    const bytes = encoder.encode(text);
    const padded = new Uint8Array((bytes.length + 4) & ~3);
    padded.set(bytes);
    return padded;
  };
  const parts = [string(address), string(`,${args.map((arg) => (typeof arg === "number" ? "i" : typeof arg === "string" ? "s" : "b")).join("")}`)];
  for (const arg of args) {
    if (typeof arg === "string") {
      parts.push(string(arg));
    } else {
      const bytes = typeof arg === "number" ? new Uint8Array(4) : new Uint8Array(4 + ((arg.length + 3) & ~3));
      const view = new DataView(bytes.buffer);
      if (typeof arg === "number") {
        view.setInt32(0, arg);
      } else {
        view.setUint32(0, arg.length);
        bytes.set(arg, 4);
      }
      parts.push(bytes);
    }
  }
  const message = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    message.set(part, at);
    at += part.length;
  }
  return message;
}

/** A BridgeTransport in memory: it keeps what the client sends on each channel, and the test delivers the rest. */
export class FakeBridgeTransport extends FakeTransport implements BridgeTransport {
  /** The text of each write to the stdin of sclang. */
  readonly stdin: string[] = [];
  /** Each message for the language server. */
  readonly lsp: string[] = [];
  /** Each order, `/start` or `/stop`. */
  readonly orders: string[] = [];
  private readonly stdio = new Listeners<StdioChunk>();
  private readonly lspMessages = new Listeners<string>();
  private readonly lspCloses = new Listeners<void>();
  private readonly starts = new Listeners<number>();
  private readonly stops = new Listeners<string>();

  start() {
    this.orders.push("/start");
  }

  stop() {
    this.orders.push("/stop");
  }

  onStart(listener: (pid: number) => void) {
    return this.starts.add(listener);
  }

  onStop(listener: (reason: string) => void) {
    return this.stops.add(listener);
  }

  deliverStart(pid: number) {
    this.starts.emit(pid);
  }

  deliverStop(reason: string) {
    this.stops.emit(reason);
  }

  sendStdin(bytes: Uint8Array) {
    if (this.closed) throw new Error("closed");
    this.stdin.push(new TextDecoder().decode(bytes));
  }

  sendLsp(json: string) {
    if (this.closed) throw new Error("closed");
    this.lsp.push(json);
  }

  onStdio(listener: (chunk: StdioChunk) => void) {
    return this.stdio.add(listener);
  }

  onLsp(listener: (json: string) => void) {
    return this.lspMessages.add(listener);
  }

  onLspClosed(listener: () => void) {
    return this.lspCloses.add(listener);
  }

  deliverStdio(chunk: StdioChunk) {
    this.stdio.emit(chunk);
  }

  deliverLsp(json: string) {
    this.lspMessages.emit(json);
  }

  closeLsp() {
    this.lspCloses.emit();
  }
}

/** A WebSocket in memory, which opens at once: it keeps what the page sends, and the test delivers messages. */
export class FakeWebSocket {
  static last: FakeWebSocket | undefined;
  readonly sent: Uint8Array[] = [];
  readonly url: string;
  binaryType = "blob";
  onopen?: () => void;
  onmessage?: (event: { data: ArrayBuffer | string }) => void;
  onclose?: (event: { code: number; reason: string }) => void;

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

  /** Replaces the WebSocket of Node with FakeWebSocket until the end of `t`. */
  static install(t: { after(fn: () => void): void }) {
    FakeWebSocket.last = undefined;
    const real = globalThis.WebSocket;
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    t.after(() => {
      globalThis.WebSocket = real;
    });
  }
}
