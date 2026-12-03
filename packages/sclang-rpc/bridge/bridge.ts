import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { Listeners } from "../src/transport.ts";

/** The close code of a client when sclang is not connected, disconnects or connects again. */
export const CLOSE_SCLANG_GONE = 4001;

/** The close code of a client that another client replaced. */
export const CLOSE_REPLACED = 4002;

export interface BridgeOptions {
  /** Where the bridge waits for sclang. Port 0 picks a free port. */
  sclang: { host: string; port: number };
  /** The port of the WebSocket on 127.0.0.1. Port 0 picks a free port. */
  wsPort: number;
  token: string;
}

export type BridgeEvent =
  | { kind: "sclang-connected" }
  | { kind: "sclang-disconnected" }
  | { kind: "client-connected" }
  | { kind: "client-closed" }
  | { kind: "client-rejected"; reason: string };

export interface Bridge {
  readonly sclangPort: number;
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

/** Starts a bridge between one WebSocket client and one connection of sclang. */
export async function startBridge(options: BridgeOptions): Promise<Bridge> {
  const events = new Listeners<BridgeEvent>();
  let sclang: net.Socket | undefined;
  let client: WebSocket | undefined;

  const tcp = net.createServer((socket) => {
    const old = sclang;
    sclang = socket;
    if (old) {
      old.destroy();
      client?.close(CLOSE_SCLANG_GONE, "sclang connected again");
    }
    events.emit({ kind: "sclang-connected" });
    socket.on("data", (chunk) => {
      if (client?.readyState === WebSocket.OPEN) client.send(chunk, { binary: true });
    });
    // Without a listener, an error event throws. A close event follows every error.
    socket.on("error", () => {});
    socket.on("close", () => {
      if (sclang !== socket) return;
      sclang = undefined;
      client?.close(CLOSE_SCLANG_GONE, "sclang is not connected");
      events.emit({ kind: "sclang-disconnected" });
    });
  });

  const wss = new WebSocketServer({ noServer: true });
  const server = http.createServer((_, response) => {
    response.writeHead(426, { Connection: "close" });
    response.end();
  });
  server.on("upgrade", (request, socket, head) => {
    const token = new URL(request.url ?? "/", "http://127.0.0.1").searchParams.get("token") ?? "";
    const reason = !sameToken(token, options.token) ? "wrong token" : !originAllowed(request.headers.origin) ? `origin ${request.headers.origin}` : undefined;
    if (reason) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      events.emit({ kind: "client-rejected", reason });
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      if (!sclang) {
        ws.close(CLOSE_SCLANG_GONE, "sclang is not connected");
        return;
      }
      client?.close(CLOSE_REPLACED, "another client connected");
      client = ws;
      events.emit({ kind: "client-connected" });
      ws.on("message", (data: Buffer) => {
        if (client === ws) sclang?.write(data);
      });
      ws.on("close", () => {
        if (client !== ws) return;
        client = undefined;
        events.emit({ kind: "client-closed" });
      });
    });
  });

  tcp.listen(options.sclang.port, options.sclang.host);
  server.listen(options.wsPort, "127.0.0.1");
  await Promise.all([once(tcp, "listening"), once(server, "listening")]);

  return {
    sclangPort: (tcp.address() as net.AddressInfo).port,
    wsPort: (server.address() as net.AddressInfo).port,
    onEvent: (listener) => events.add(listener),
    async close() {
      client?.close(1001, "the bridge stopped");
      sclang?.destroy();
      wss.close();
      server.closeAllConnections();
      await Promise.all([new Promise((resolve) => tcp.close(resolve)), new Promise((resolve) => server.close(resolve))]);
    },
  };
}

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
