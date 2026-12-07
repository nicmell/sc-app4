const encoder = new TextEncoder();

/** A request as the quark reads it from a datagram: the OSC message `/rpc` with type tags `,b` and the JSON as a blob. */
export function encodeRequest(json: string): Uint8Array<ArrayBuffer> {
  return encodeBlobMessage("/rpc", encoder.encode(json));
}

/** Bytes for the stdin of sclang, as the bridge reads them: the OSC message `/stdio` with the bytes as a blob. */
export function encodeStdin(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return encodeBlobMessage("/stdio", bytes);
}

/** A message for the language server, as the bridge reads it: the OSC message `/lsp` with the JSON as a blob. */
export function encodeLsp(json: string): Uint8Array<ArrayBuffer> {
  return encodeBlobMessage("/lsp", encoder.encode(json));
}

/** An order for the bridge, such as `/start` or `/stop`: the OSC message `address` without arguments. */
export function encodeOrder(address: string): Uint8Array<ArrayBuffer> {
  const parts = [oscString(address), oscString(",")];
  const frame = new Uint8Array(parts[0].length + parts[1].length);
  frame.set(parts[0]);
  frame.set(parts[1], parts[0].length);
  return frame;
}

/** An OSC message of the bridge: its address, and its arguments of the types `b`, `i` and `s`. */
export interface OscMessage {
  address: string;
  args: (Uint8Array | number | string)[];
}

const decoder = new TextDecoder();

/** Reads an OSC message of the bridge. Undefined for a message that is not one. */
export function decodeMessage(frame: Uint8Array): OscMessage | undefined {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let at = 0;
  const string = () => {
    const end = frame.indexOf(0, at);
    if (end < 0) throw new RangeError("a string without its end");
    const text = decoder.decode(frame.subarray(at, end));
    at = padded4(end + 1);
    return text;
  };
  try {
    const address = string();
    const tags = at < frame.length ? string() : ",";
    if (!address.startsWith("/") || !tags.startsWith(",")) return undefined;
    const args: OscMessage["args"] = [];
    for (const tag of tags.slice(1)) {
      if (tag === "b") {
        const size = view.getUint32(at);
        if (at + 4 + size > frame.length) return undefined;
        args.push(frame.subarray(at + 4, at + 4 + size));
        at += 4 + padded4(size);
      } else if (tag === "i") {
        args.push(view.getInt32(at));
        at += 4;
      } else if (tag === "s") {
        args.push(string());
      } else {
        return undefined;
      }
    }
    return { address, args };
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/** The OSC message `address` with type tags `,b` and `bytes` as its blob. */
function encodeBlobMessage(address: string, bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const parts = [oscString(address), oscString(",b"), oscBlob(bytes)];
  const frame = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    frame.set(part, at);
    at += part.length;
  }
  return frame;
}

function oscString(text: string): Uint8Array {
  const bytes = encoder.encode(text);
  const padded = new Uint8Array(padded4(bytes.length + 1));
  padded.set(bytes);
  return padded;
}

function oscBlob(bytes: Uint8Array): Uint8Array {
  const blob = new Uint8Array(4 + padded4(bytes.length));
  new DataView(blob.buffer).setUint32(0, bytes.length);
  blob.set(bytes, 4);
  return blob;
}

function padded4(length: number): number {
  return (length + 3) & ~3;
}

/** The line of the notification `unreachable`, which a bridge sends when nothing listens at the port of sclang. */
export function unreachableLine(message: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", method: "unreachable", params: { message } })}\n`);
}

/** Splits a stream of bytes into lines of UTF-8 text. */
export class LineDecoder {
  private readonly decoder = new TextDecoder();
  private rest = "";

  /** The lines that `chunk` completes, without their newline. */
  push(chunk: Uint8Array): string[] {
    const lines = (this.rest + this.decoder.decode(chunk, { stream: true })).split("\n");
    this.rest = lines.pop() ?? "";
    return lines;
  }
}
