import dgram from "node:dgram";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { listeningPort } from "../src/bridge/bridge.ts";

import type { PluginConfig } from "../src/plugin.ts";
import type { ChildProcess } from "node:child_process";
import type { ClientRequest, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { TestContext } from "node:test";
import type { WebSocket } from "ws";

/** A new folder `sclang-rpc-bridge-<name>-…` in the temporary folder of the system, which the end of `t` removes. */
export function temporaryFolder(t: TestContext, name: string): string {
  const folder = mkdtempSync(
    path.join(os.tmpdir(), `sclang-rpc-bridge-${name}-`),
  );
  t.after(() => {
    rmSync(folder, { recursive: true, force: true });
  });
  return folder;
}

/** Writes `files`, by their paths under `folder`, with the folders that they need, and returns `folder`. */
export function writeFiles(
  folder: string,
  files: Record<string, string>,
): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), text);
  }
  return folder;
}

/** A TCP port of 127.0.0.1 where nothing listens. */
export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = listeningPort(server);
  await new Promise((resolve) => {
    server.close(resolve);
  });
  return port;
}

/** A UDP port of 127.0.0.1 where nothing listens. */
export async function freeUdpPort(): Promise<number> {
  const socket = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => {
    socket.bind(0, "127.0.0.1", resolve);
  });
  const { port } = socket.address();
  await new Promise<void>((resolve) => {
    socket.close(() => {
      resolve();
    });
  });
  return port;
}

/** The status of an HTTP request to `port`: 426 while a bridge listens there, undefined when nothing does. */
export async function statusAt(port: number): Promise<number | undefined> {
  try {
    const response = await responseTo(http.get(`http://127.0.0.1:${port}/`));
    response.resume();
    return response.statusCode;
  } catch {
    return undefined;
  }
}

export async function sleep(ms: number): Promise<void> {
  await delay(ms);
}

/** Waits until `check` holds, for at most `timeout` ms, and tells whether it did. */
export async function waitFor(
  check: () => boolean | Promise<boolean>,
  timeout = 10_000,
): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) {
      return true;
    }
    await sleep(50);
  }
  return false;
}

/** A widget to the panel, whose component is src/Slider.tsx. */
export const slider = {
  id: "a.slider",
  slot: "panel",
  title: "A",
  component: "./src/Slider.tsx",
} as const;

/** The configuration of the plugin `a`, with the widget `slider`, and `more`. */
export function pluginConfig(more: Partial<PluginConfig> = {}): PluginConfig {
  return { id: "a", widgets: [slider], ...more };
}

/** The next datagram of `socket`, and its sender. */
export async function nextDatagram(
  socket: dgram.Socket,
): Promise<[datagram: Buffer, from: dgram.RemoteInfo]> {
  return await new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.once("message", (datagram, from) => {
      socket.off("error", reject);
      resolve([datagram, from]);
    });
  });
}

/** The response to `request`. */
export async function responseTo(
  request: ClientRequest,
): Promise<IncomingMessage> {
  return await new Promise((resolve, reject) => {
    request.once("error", reject);
    request.once("response", (response) => {
      request.off("error", reject);
      resolve(response);
    });
  });
}

/** The socket of the upgrade that `request` asks for. */
export async function upgradeOf(request: ClientRequest): Promise<Duplex> {
  return await new Promise((resolve, reject) => {
    request.once("error", reject);
    request.once("upgrade", (_response, socket) => {
      request.off("error", reject);
      resolve(socket);
    });
  });
}

/** The code and the reason of the close of `ws`. */
export async function closeOf(
  ws: WebSocket,
): Promise<{ code: number; reason: string }> {
  return await new Promise((resolve) => {
    ws.once("close", (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });
}

/** The next message of `ws`, which must be binary. */
export async function nextBinary(ws: WebSocket): Promise<Buffer> {
  return await new Promise((resolve, reject) => {
    ws.once("error", reject);
    ws.once("message", (data, isBinary) => {
      ws.off("error", reject);
      if (isBinary && Buffer.isBuffer(data)) {
        resolve(data);
      } else {
        reject(new Error("not a binary message"));
      }
    });
  });
}

/** The exit code of `child` at its `event`, or null after a signal. */
export async function exitCode(
  child: ChildProcess,
  event: "close" | "exit",
): Promise<number | null> {
  return await new Promise((resolve) => {
    child.once(event, (code: number | null) => {
      resolve(code);
    });
  });
}
