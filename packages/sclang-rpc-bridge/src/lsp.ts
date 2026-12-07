// The channel of the language server: sclang dials a TCP port of the bridge, and the page reaches the LanguageServer
// quark through the WebSocket at /lsp. docs/bridge.md holds its rules, which crates/bridge/src/lsp.rs follows too.
import { once } from "node:events";
import net, { type AddressInfo } from "node:net";
import { CLOSE_REPLACED } from "sclang-rpc";
import { WebSocket } from "ws";

/** Close code of the client of /lsp when the connection of sclang ends. */
export const CLOSE_GONE = 1011;

/** The longest header of a message of sclang. */
export const MAX_HEADER = 1024;

/** The longest message of sclang. */
export const MAX_BODY = 64 << 20;

export type LspEvent =
  | { kind: "lsp-connected" }
  | { kind: "lsp-closed" }
  | { kind: "lsp-invalid"; what: string }
  | { kind: "lsp-refused" }
  | { kind: "lsp-accept-failed"; error: string };

/** The channel, with its listener bound. */
export interface LanguageServerChannel {
  readonly port: number;
  /** Serves a client of /lsp, until it closes, another client replaces it, or the language server goes. */
  serve(ws: WebSocket): void;
  close(): Promise<void>;
}

const ignoreError = () => {};

/**
 * Binds the listener of the channel on 127.0.0.1 at `port`, where port 0 picks a free port, and joins the connection
 * of sclang to one client of /lsp. Rejects when the port is busy.
 */
export async function openLspChannel(port: number, emit: (event: LspEvent) => void): Promise<LanguageServerChannel> {
  let lastId = 0;
  let sclang: { id: number; socket: net.Socket } | undefined;
  let queue: Uint8Array[] = [];
  let client: { id: number; ws: WebSocket } | undefined;
  const utf8 = new TextDecoder("utf-8", { fatal: true });

  const toClient = (id: number, body: Uint8Array) => {
    if (sclang?.id !== id || !client) return;
    let text: string;
    try {
      text = utf8.decode(body);
    } catch {
      return emit({ kind: "lsp-invalid", what: "a message that is not UTF-8" });
    }
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(text);
  };

  const toSclang = (clientId: number, packet: Uint8Array) => {
    if (client?.id !== clientId) return;
    if (sclang) sclang.socket.write(packet);
    else queue.push(packet);
  };

  const connect = (socket: net.Socket) => {
    if (sclang) {
      socket.destroy();
      return emit({ kind: "lsp-refused" });
    }
    const id = ++lastId;
    sclang = { id, socket };
    for (const packet of queue) socket.write(packet);
    queue = [];
    const decoder = new ContentLengthDecoder();
    socket.on("data", (chunk: Buffer) => {
      let bodies: Uint8Array[];
      try {
        bodies = decoder.push(chunk);
      } catch (error) {
        emit({ kind: "lsp-invalid", what: error instanceof Error ? error.message : String(error) });
        socket.destroy();
        return;
      }
      for (const body of bodies) toClient(id, body);
    });
    socket.on("error", ignoreError);
    socket.on("close", () => {
      if (sclang?.id !== id) return;
      sclang = undefined;
      client?.ws.close(CLOSE_GONE, "the language server is gone");
      emit({ kind: "lsp-closed" });
    });
    emit({ kind: "lsp-connected" });
  };

  const server = net.createServer(connect);
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  // Without a listener, an error of accept, such as EMFILE, ends the process.
  server.on("error", (error) => emit({ kind: "lsp-accept-failed", error: error.message }));

  return {
    port: (server.address() as AddressInfo).port,
    serve(ws) {
      const id = ++lastId;
      queue = [];
      client?.ws.close(CLOSE_REPLACED, "another client connected");
      client = { id, ws };
      ws.on("error", ignoreError);
      ws.on("message", (data: Buffer) => toSclang(id, oscLspMessage(data)));
      ws.on("close", () => {
        if (client?.id !== id) return;
        client = undefined;
        queue = [];
      });
    },
    async close() {
      client?.ws.close(1001, "the bridge stopped");
      sclang?.socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** The packet of `message` for sclang: the OSC message `/lsp` with `message` as a blob, after its length in 4 bytes, big-endian, as sclang reads OSC over TCP. */
export function oscLspMessage(message: Uint8Array): Buffer {
  const size = 16 + ((message.length + 3) & ~3);
  const packet = Buffer.alloc(4 + size);
  packet.writeUInt32BE(size, 0);
  packet.write("/lsp\0\0\0\0,b\0\0", 4, "latin1");
  packet.writeUInt32BE(message.length, 16);
  packet.set(message, 20);
  return packet;
}

/** Cuts the stream of the LanguageServer quark into the bodies of its messages, each after a header with Content-Length. */
export class ContentLengthDecoder {
  private buffer = Buffer.alloc(0);

  /** The bodies that `chunk` completes. Throws on a header without a valid Content-Length, or over MAX_HEADER, and on a body over MAX_BODY. */
  push(chunk: Uint8Array): Uint8Array[] {
    this.buffer = this.buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, chunk]);
    const bodies: Uint8Array[] = [];
    for (;;) {
      const head = this.buffer.subarray(0, MAX_HEADER + 4);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) {
        if (head.length < this.buffer.length) throw new Error(`a header longer than ${MAX_HEADER} bytes`);
        return bodies;
      }
      const header = this.buffer.subarray(0, end).toString("latin1");
      const length = contentLength(header);
      if (length === undefined) throw new Error(`a header without Content-Length: ${JSON.stringify(header)}`);
      if (length > MAX_BODY) throw new Error(`a message of ${length} bytes, over the limit of ${MAX_BODY}`);
      const start = end + 4;
      if (this.buffer.length < start + length) return bodies;
      bodies.push(this.buffer.subarray(start, start + length));
      this.buffer = this.buffer.subarray(start + length);
    }
  }
}

function contentLength(header: string): number | undefined {
  for (const line of header.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 0 || line.slice(0, colon).trim().toLowerCase() !== "content-length") continue;
    const value = line.slice(colon + 1).trim();
    return /^\d+$/.test(value) ? Number(value) : undefined;
  }
  return undefined;
}
