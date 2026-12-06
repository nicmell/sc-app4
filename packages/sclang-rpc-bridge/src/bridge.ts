import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { CLOSE_REPLACED } from "sclang-rpc";
import { connectUdp, udpTransport } from "sclang-rpc/node";
import sirv from "sirv";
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
  // dev looks for each file at each request, so a new build needs no new start. etag adds Cache-Control: no-cache.
  const files = options.files ? sirv(options.files, { dev: true, etag: true }) : undefined;
  const server = http.createServer((request, response) => {
    if (files && (request.method === "GET" || request.method === "HEAD")) {
      // sirv gives a reversed Range, such as bytes=10-5, to createReadStream, which throws and ends the process.
      delete request.headers.range;
      // sirv pipes each file with no listener of its errors, so an open that fails would end the process too.
      response.on("pipe", (source) => source.on("error", () => response.destroy()));
      files(request, response, () => {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("not found\n");
      });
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
