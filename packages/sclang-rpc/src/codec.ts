const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A request as the quark reads it from a datagram: the OSC message `/rpc` with type tags `,b` and the JSON as a blob. */
export function encodeRequest(json: string): Uint8Array<ArrayBuffer> {
  const parts = [oscString("/rpc"), oscString(",b"), oscBlob(encoder.encode(json))];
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

/** A part of a page of a scope: the OSC message `/scope` of the quark. */
export interface ScopePart {
  scope: string;
  page: number;
  numChannels: number;
  frames: number;
  /** The index of its first sample in the interleaved samples of the page. */
  offset: number;
  data: Float32Array;
}

const SCOPE_TAGS = /^,i{5}f*$/;

/** Reads the OSC message `/scope`: five ints, then the samples. Any other message gives undefined. */
export function decodeScopePart(bytes: Uint8Array): ScopePart | undefined {
  let at = 0;
  const string = () => {
    const end = bytes.indexOf(0, at);
    if (end < 0) return undefined;
    const text = decoder.decode(bytes.subarray(at, end));
    at = padded4(end + 1);
    return text;
  };
  if (string() !== "/scope") return undefined;
  const tags = string();
  if (tags === undefined || !SCOPE_TAGS.test(tags)) return undefined;
  const count = tags.length - 6;
  if (at + 4 * (5 + count) > bytes.byteLength) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const int = (index: number) => view.getInt32(at + 4 * index);
  const data = new Float32Array(count);
  for (let i = 0; i < count; i++) data[i] = view.getFloat32(at + 4 * (5 + i));
  return { scope: String(int(0)), page: int(1), numChannels: int(2), frames: int(3), offset: int(4), data };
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
