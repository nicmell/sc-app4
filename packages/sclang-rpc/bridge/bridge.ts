import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { connectUdp, udpTransport } from "../src/node.ts";
import { CLOSE_REPLACED, Listeners } from "../src/transport.ts";

export interface BridgeOptions {
  /** The UDP address of sclang. */
  sclang: { host: string; port: number };
  /** The port of the WebSocket on 127.0.0.1. Port 0 picks a free port. */
  wsPort: number;
  token: string;
}

export type BridgeEvent =
  | { kind: "client-connected" }
  | { kind: "client-closed" }
  | { kind: "client-rejected"; reason: string }
  | { kind: "unreachable" };

export interface Bridge {
  readonly wsPort: number;
  /** Adds a listener, and returns the function that removes it. */
  onEvent(listener: (event: BridgeEvent) => void): () => void;
  close(): Promise<void>;
}

/** The origins of the pages that may connect: none, the Tauri app and local pages. */
export function originAllowed(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    if (url.protocol === "tauri:") return url.hostname === "localhost";
    return (url.protocol === "http:" || url.protocol === "https:") && ["localhost", "127.0.0.1", "tauri.localhost"].includes(url.hostname);
  } catch {
    return false;
  }
}

/** Starts a bridge between one WebSocket client and the UDP port of sclang. */
export async function startBridge(options: BridgeOptions): Promise<Bridge> {
  const events = new Listeners<BridgeEvent>();
  let client: WebSocket | undefined;

  const wss = new WebSocketServer({ noServer: true });
  const server = http.createServer((_, response) => {
    response.writeHead(426, { Connection: "close" });
    response.end();
  });
  server.on("upgrade", async (request, socket, head) => {
    const token = new URL(request.url ?? "/", "http://127.0.0.1").searchParams.get("token") ?? "";
    const reason = !sameToken(token, options.token) ? "wrong token" : !originAllowed(request.headers.origin) ? `origin ${request.headers.origin}` : undefined;
    if (reason) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      events.emit({ kind: "client-rejected", reason });
      return;
    }
    const udp = await connectUdp(options.sclang.host, options.sclang.port);
    if (socket.destroyed) return udp.close();
    wss.handleUpgrade(request, socket, head, (ws) => {
      const sclang = udpTransport(udp);
      client?.close(CLOSE_REPLACED, "another client connected");
      client = ws;
      events.emit({ kind: "client-connected" });
      sclang.onData((datagram) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(datagram, { binary: true });
      });
      udp.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "ECONNREFUSED") events.emit({ kind: "unreachable" });
      });
      ws.on("message", (data: Buffer) => sclang.send(new Uint8Array(data)));
      ws.on("close", () => {
        sclang.close();
        if (client !== ws) return;
        client = undefined;
        events.emit({ kind: "client-closed" });
      });
    });
  });

  server.listen(options.wsPort, "127.0.0.1");
  await once(server, "listening");

  return {
    wsPort: (server.address() as AddressInfo).port,
    onEvent: (listener) => events.add(listener),
    async close() {
      client?.close(1001, "the bridge stopped");
      wss.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
