import { Listeners, type CloseInfo, type Transport } from "../../src/transport.ts";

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
