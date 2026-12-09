import { isRecord } from "../../src/guards.ts";
import { Listeners } from "../../src/listeners.ts";

import type { CloseInfo, Transport } from "../../src/transport.ts";

/** Reads a request datagram the way the quark does, and returns its message. */
export function decodeRequest(frame: Uint8Array): {
  message: Record<string, unknown>;
} {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let at = 0;
  const string = () => {
    const end = frame.indexOf(0, at);
    const text = new TextDecoder().decode(frame.subarray(at, end));
    at = (end + 4) & ~3;
    return text;
  };
  if (string() !== "/rpc" || string() !== ",b") {
    throw new Error("not a /rpc message");
  }
  const size = view.getUint32(at);
  const message: unknown = JSON.parse(
    new TextDecoder().decode(frame.subarray(at + 4, at + 4 + size)),
  );
  if (!isRecord(message)) {
    throw new TypeError(
      `the JSON of the request is no object: ${JSON.stringify(message)}`,
    );
  }
  return { message };
}

function oscString(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  const padded = new Uint8Array((bytes.length + 4) & ~3);
  padded.set(bytes);
  return padded;
}

/** An OSC message with ints (i), floats (f), strings (s) and blobs (b), as sclang sends it. */
export function oscMessage(
  address: string,
  tags: string,
  args: (number | string | Uint8Array)[],
): Uint8Array {
  const parts = [oscString(address), oscString(`,${tags}`)];
  for (const [index, tag] of Array.from(tags).entries()) {
    const arg = args[index];
    if (tag === "s") {
      parts.push(oscString(String(arg)));
      continue;
    }
    if (tag === "b") {
      if (!(arg instanceof Uint8Array)) {
        throw new TypeError(`the argument ${index} of ${address} is no blob`);
      }
      const bytes = arg;
      const blob = new Uint8Array(4 + ((bytes.length + 3) & ~3));
      new DataView(blob.buffer).setInt32(0, bytes.length);
      blob.set(bytes, 4);
      parts.push(blob);
      continue;
    }
    const number = new Uint8Array(4);
    if (tag === "i") {
      new DataView(number.buffer).setInt32(0, Number(arg));
    } else {
      new DataView(number.buffer).setFloat32(0, Number(arg));
    }
    parts.push(number);
  }
  const message = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    message.set(part, at);
    at += part.length;
  }
  return message;
}

/** The OSC message `/rpc` with `message` as its JSON string, as the quark sends a response or a notification. */
export function reply(message: unknown): Uint8Array {
  return oscMessage("/rpc", "s", [JSON.stringify(message)]);
}

/** A transport in memory: it keeps what the client sends, and the test delivers bytes or closes it. */
export class FakeTransport implements Transport {
  readonly sent: { message: Record<string, unknown> }[] = [];
  closed = false;
  private readonly data = new Listeners<Uint8Array>();
  private readonly closes = new Listeners<CloseInfo>();

  send(bytes: Uint8Array): void {
    if (this.closed) {
      throw new Error("closed");
    }
    this.sent.push(decodeRequest(bytes));
  }

  onData(listener: (chunk: Uint8Array) => void): () => void {
    return this.data.add(listener);
  }

  onClose(listener: (info: CloseInfo) => void): () => void {
    return this.closes.add(listener);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.closes.emit({ reason: "closed by the test" });
  }

  deliver(bytes: Uint8Array): void {
    this.data.emit(bytes);
  }

  /** The message of the last request sent. */
  last(): Record<string, unknown> {
    const request = this.sent.at(-1);
    if (!request) {
      throw new Error("nothing sent");
    }
    return request.message;
  }
}
