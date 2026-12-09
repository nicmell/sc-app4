import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

import type { PluginConfig } from "../src/plugin.ts";
import type { IncomingMessage } from "node:http";
import type { TestContext } from "node:test";

/** A new folder `sclang-rpc-bridge-<name>-…` in the temporary folder of the system, which the end of `t` removes. */
export function tempDir(t: TestContext, name: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), `sclang-rpc-bridge-${name}-`));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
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

/** A TCP port of 127.0.0.1 where nothing listens. */
export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** The status of an HTTP request to `port`: 426 while a bridge listens there, undefined when nothing does. */
export async function statusAt(port: number): Promise<number | undefined> {
  try {
    const [response] = (await once(
      http.get(`http://127.0.0.1:${port}/`),
      "response",
    )) as [IncomingMessage];
    response.resume();
    return response.statusCode;
  } catch {
    return undefined;
  }
}

export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `check` holds, for at most `timeout` ms, and tells whether it did. */
export async function waitFor(
  check: () => boolean | Promise<boolean>,
  timeout = 10_000,
): Promise<boolean> {
  for (
    const start = Date.now();
    Date.now() - start < timeout;
    await sleep(50)
  ) {
    if (await check()) {
      return true;
    }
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
