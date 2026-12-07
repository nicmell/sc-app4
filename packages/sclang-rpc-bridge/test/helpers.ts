import dgram from "node:dgram";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { decodeMessage, type OscMessage } from "sclang-rpc";
import type { WebSocket } from "ws";
import type { PluginConfig } from "../src/plugin.ts";

/** A new folder `sclang-rpc-bridge-<name>-…` in the temporary folder of the system, which the end of `t` removes. */
export function tempDir(t: TestContext, name: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), `sclang-rpc-bridge-${name}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes `files`, by their paths under `dir`, with the folders that they need, and returns `dir`. */
export function writeFiles(dir: string, files: Record<string, string>): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

/** A fake sclang: an executable script in a new folder that runs `body` with sh, and its path. */
export function fakeSclang(t: TestContext, body: string): string {
  const dir = tempDir(t, "sclang");
  const script = path.join(dir, "sclang");
  writeFileSync(script, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return script;
}

/** A path of sclang that leads nowhere: a bridge that starts it sends /stop with the error. */
export const NOWHERE = "/nowhere/sclang";

/** A TCP port of 127.0.0.1 where nothing listens. */
export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `check` holds, for at most `timeout` ms, and tells whether it did. */
export async function waitFor(check: () => boolean | Promise<boolean>, timeout = 10_000): Promise<boolean> {
  for (const start = Date.now(); Date.now() - start < timeout; await sleep(50)) {
    if (await check()) return true;
  }
  return false;
}

/** A widget in the panel, whose component is src/Slider.tsx. */
export const slider = { id: "a.slider", slot: "panel", title: "A", component: "./src/Slider.tsx" } as const;

/** The configuration of the plugin `a`, with the widget `slider`, and `more`. */
export function pluginConfig(more: Partial<PluginConfig> = {}): PluginConfig {
  return { id: "a", widgets: [slider], ...more };
}

/** The messages of a bridge to a client of its WebSocket, in order: none goes lost between two waits. */
export class Inbox {
  private readonly messages: OscMessage[] = [];
  private wake: (() => void) | undefined;

  constructor(ws: WebSocket) {
    ws.on("message", (data: Buffer) => {
      const message = decodeMessage(data);
      if (!message) return;
      this.messages.push(message);
      this.wake?.();
    });
  }

  /** The arguments of the next message at `address`, past the messages at other addresses. */
  async next(address: string, timeout = 5_000): Promise<OscMessage["args"]> {
    const deadline = Date.now() + timeout;
    for (;;) {
      const index = this.messages.findIndex((message) => message.address === address);
      if (index >= 0) return this.messages.splice(0, index + 1)[index].args;
      if (Date.now() > deadline) throw new Error(`no ${address} within ${timeout} ms`);
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        setTimeout(resolve, 50);
      });
    }
  }
}

/** A UDP port of 127.0.0.1 where nothing listens. */
export async function freeUdpPort(): Promise<number> {
  const socket = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}
