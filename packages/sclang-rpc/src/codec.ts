const encoder = new TextEncoder();

/** A request as the quark reads it from a datagram: the OSC message `/rpc` with type tags `,b` and the JSON as a blob. */
export function encodeRequest(json: string): Uint8Array<ArrayBuffer> {
  return encodeBlobMessage("/rpc", encoder.encode(json));
}

/** Bytes for the stdin of sclang, as the Rust bridge reads them: the OSC message `/stdio/send` with the bytes as a blob. */
export function encodeStdin(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return encodeBlobMessage("/stdio/send", bytes);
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
