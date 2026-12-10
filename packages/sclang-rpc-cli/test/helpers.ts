import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { onTestFinished } from "@rstest/core";

import type { PluginConfig } from "../src/plugin.ts";
import type { AddressInfo } from "node:net";

/** A new folder `sclang-rpc-cli-<name>-…` in the temporary folder of the system, which the end of the test removes. */
export function temporaryFolder(name: string): string {
  const folder = mkdtempSync(path.join(os.tmpdir(), `sclang-rpc-cli-${name}-`));
  onTestFinished(() => {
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

/** The port that `server` listens on. Throws if it listens on no port. */
export function listeningPort(server: {
  address: () => AddressInfo | string | null;
}): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the server listens on no port");
  }
  return address.port;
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

/** The status of an HTTP request to `port`: 426 while a bridge listens there, undefined when nothing does. */
export async function statusAt(port: number): Promise<number | undefined> {
  try {
    const response = await new Promise<http.IncomingMessage>(
      (resolve, reject) => {
        http.get(`http://127.0.0.1:${port}/`, resolve).once("error", reject);
      },
    );
    response.resume();
    return response.statusCode;
  } catch {
    return undefined;
  }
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
    await delay(50);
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
