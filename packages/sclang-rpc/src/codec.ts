const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A request as the quark reads it from a datagram: the OSC message `/rpc` with type tags `,b` and the JSON as a blob. */
export function encodeRequest(json: string): Uint8Array<ArrayBuffer> {
  return concat([
    oscString("/rpc"),
    oscString(",b"),
    oscBlob(encoder.encode(json)),
  ]);
}

/** A response or a notification as the quark sends it: the OSC message `/rpc` with type tags `,s` and the JSON as a string. */
export function rpcMessage(json: string): Uint8Array<ArrayBuffer> {
  return concat([oscString("/rpc"), oscString(",s"), oscString(json)]);
}

/** The notification `unreachable`, which a bridge sends when nothing listens at the port of sclang. */
export function unreachableMessage(message: string): Uint8Array<ArrayBuffer> {
  return rpcMessage(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "unreachable",
      params: { message },
    }),
  );
}

/** An argument of an OSC message: a number for the types `i` and `f`, a string for `s`, bytes for `b`. */
export type OscArgument = number | string | Uint8Array;

export interface OscMessage {
  address: string;
  args: OscArgument[];
}

/** Reads one OSC message with the types that sclang sends. A bundle, an unknown type or a datagram cut short give undefined. */
export function decodeOsc(bytes: Uint8Array): OscMessage | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const string = () => {
    const end = bytes.indexOf(0, at);
    if (end < 0) {
      return undefined;
    }
    const text = decoder.decode(bytes.subarray(at, end));
    at = padded4(end + 1);
    return text;
  };
  const address = string();
  if (address?.startsWith("/") !== true) {
    return undefined;
  }
  const tags = string();
  if (tags?.startsWith(",") !== true) {
    return undefined;
  }
  const args: OscArgument[] = [];
  for (const tag of tags.slice(1)) {
    if (tag === "s") {
      const text = string();
      if (text === undefined) {
        return undefined;
      }
      args.push(text);
      continue;
    }
    if (at + 4 > bytes.byteLength) {
      return undefined;
    }
    if (tag === "i") {
      args.push(view.getInt32(at));
      at += 4;
    } else if (tag === "f") {
      args.push(view.getFloat32(at));
      at += 4;
    } else if (tag === "b") {
      const size = view.getInt32(at);
      if (size < 0 || at + 4 + size > bytes.byteLength) {
        return undefined;
      }
      args.push(bytes.slice(at + 4, at + 4 + size));
      at = padded4(at + 4 + size);
    } else {
      return undefined;
    }
  }
  return { address, args };
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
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
