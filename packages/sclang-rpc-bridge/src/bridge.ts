import { once } from "node:events";
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { CLOSE_REPLACED } from "sclang-rpc";
import { connectUdp, udpTransport } from "sclang-rpc/node";
import { WebSocket, WebSocketServer } from "ws";

export interface BridgeOptions {
  /** The UDP address of sclang. */
  sclang: { host: string; port: number };
  /** The port of the WebSocket on 127.0.0.1. Port 0 picks a free port. */
  wsPort: number;
  /** A folder that the bridge serves over HTTP on the same port, such as the built page of a plugin. */
  files?: string;
}

export type BridgeEvent =
  | { kind: "client-connected" }
  | { kind: "client-closed" }
  | { kind: "unreachable" };

export interface Bridge {
  readonly wsPort: number;
  /** Adds a listener, and returns the function that removes it. */
  onEvent(listener: (event: BridgeEvent) => void): () => void;
  close(): Promise<void>;
}

/** The media types of the files that the bridge serves, by extension. */
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** Answers `request` with a file of `files`, where `/` is index.html. A path outside the folder, or a missing file, gets 404. */
async function serveFile(files: string, request: http.IncomingMessage, response: http.ServerResponse) {
  let pathname = "";
  try {
    pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
  } catch {}
  const file = path.join(files, pathname === "/" ? "index.html" : pathname);
  const inside = path.relative(files, file);
  let body: Buffer | undefined;
  if (pathname && !inside.startsWith("..") && !path.isAbsolute(inside)) body = await readFile(file).catch(() => undefined);
  if (!body) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("not found\n");
    return;
  }
  response.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Content-Length": body.length });
  response.end(request.method === "HEAD" ? undefined : body);
}

/**
 * Starts a bridge between one WebSocket client and the UDP port of sclang. With `files`, the bridge also serves that
 * folder to GET and HEAD. Every other request without an upgrade gets 426.
 */
export async function startBridge(options: BridgeOptions): Promise<Bridge> {
  const listeners = new Set<(event: BridgeEvent) => void>();
  const emit = (event: BridgeEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  let client: WebSocket | undefined;

  const wss = new WebSocketServer({ noServer: true });
  const server = http.createServer((request, response) => {
    if (options.files && (request.method === "GET" || request.method === "HEAD")) {
      void serveFile(options.files, request, response);
      return;
    }
    response.writeHead(426, { Connection: "close" });
    response.end();
  });
  server.on("upgrade", async (request, socket, head) => {
    const udp = await connectUdp(options.sclang.host, options.sclang.port);
    if (socket.destroyed) return udp.close();
    wss.handleUpgrade(request, socket, head, (ws) => {
      const sclang = udpTransport(udp);
      client?.close(CLOSE_REPLACED, "another client connected");
      client = ws;
      emit({ kind: "client-connected" });
      sclang.onData((datagram) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(datagram, { binary: true });
      });
      udp.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "ECONNREFUSED") emit({ kind: "unreachable" });
      });
      ws.on("message", (data: Buffer) => sclang.send(new Uint8Array(data)));
      ws.on("close", () => {
        sclang.close();
        if (client !== ws) return;
        client = undefined;
        emit({ kind: "client-closed" });
      });
    });
  });

  server.listen(options.wsPort, "127.0.0.1");
  await once(server, "listening");

  return {
    wsPort: (server.address() as AddressInfo).port,
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      client?.close(1001, "the bridge stopped");
      wss.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
