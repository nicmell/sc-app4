import { Listeners, type CloseInfo, type Transport } from "../../src/transport.ts";

/** Reads a request frame the way the quark does, and returns its token and message. */
export function decodeRequest(frame: Uint8Array): { token: string; message: Record<string, unknown> } {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  if (view.getUint32(0) !== frame.length - 4) throw new Error("the length does not match the frame");
  let at = 4;
  const string = () => {
    const end = frame.indexOf(0, at);
    const text = new TextDecoder().decode(frame.subarray(at, end));
    at = (end + 4) & ~3;
    return text;
  };
  if (string() !== "/tauri/ipc" || string() !== ",sb") throw new Error("not a /tauri/ipc message");
  const token = string();
  const size = view.getUint32(at);
  const message = JSON.parse(new TextDecoder().decode(frame.subarray(at + 4, at + 4 + size)));
  return { token, message };
}

/** One NDJSON line with `message`, as the quark sends it. */
export function line(message: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(message)}\n`);
}

/** A transport in memory: it keeps what the client sends, and the test delivers bytes or closes it. */
export class FakeTransport implements Transport {
  readonly sent: { token: string; message: Record<string, unknown> }[] = [];
  closed = false;
  private readonly data = new Listeners<Uint8Array>();
  private readonly closes = new Listeners<CloseInfo>();

  send(bytes: Uint8Array) {
    if (this.closed) throw new Error("closed");
    this.sent.push(decodeRequest(bytes));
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
