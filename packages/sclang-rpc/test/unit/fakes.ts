import { Listeners, type CloseInfo, type Transport } from "../../src/transport.ts";

/** Reads a request datagram the way the quark does, and returns its message. */
export function decodeRequest(frame: Uint8Array): { message: Record<string, unknown> } {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let at = 0;
  const string = () => {
    const end = frame.indexOf(0, at);
    const text = new TextDecoder().decode(frame.subarray(at, end));
    at = (end + 4) & ~3;
    return text;
  };
  if (string() !== "/rpc" || string() !== ",b") throw new Error("not a /rpc message");
  const size = view.getUint32(at);
  const message = JSON.parse(new TextDecoder().decode(frame.subarray(at + 4, at + 4 + size)));
  return { message };
}

function oscString(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  const padded = new Uint8Array((bytes.length + 4) & ~3);
  padded.set(bytes);
  return padded;
}

/** An OSC message with ints (i), floats (f) and strings (s), as sclang sends it. */
export function oscMessage(address: string, tags: string, args: (number | string)[]): Uint8Array {
  const parts = [oscString(address), oscString(`,${tags}`)];
  [...tags].forEach((tag, i) => {
    if (tag === "s") return void parts.push(oscString(String(args[i])));
    const bytes = new Uint8Array(4);
    if (tag === "i") new DataView(bytes.buffer).setInt32(0, Number(args[i]));
    else new DataView(bytes.buffer).setFloat32(0, Number(args[i]));
    parts.push(bytes);
  });
  const message = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    message.set(part, at);
    at += part.length;
  }
  return message;
}

/** The OSC message `/scope` with a part of a page, as the quark sends it. */
export function scopePart(scope: number, page: number, numChannels: number, frames: number, offset: number, data: number[]): Uint8Array {
  return oscMessage("/scope", `iiiii${"f".repeat(data.length)}`, [scope, page, numChannels, frames, offset, ...data]);
}

/** One NDJSON line with `message`, as the quark sends it. */
export function line(message: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(message)}\n`);
}

/** A transport in memory: it keeps what the client sends, and the test delivers bytes or closes it. */
export class FakeTransport implements Transport {
  readonly sent: { message: Record<string, unknown> }[] = [];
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
