import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** The configuration of a bridge: the UDP address of sclang and the port of the WebSocket. */
export interface Config {
  sclang: string;
  wsPort: number;
}

export const DEFAULT_SCLANG = "127.0.0.1:57120";
export const DEFAULT_WS_PORT = 57131;

/** The name of the configuration file in the folder of a plugin. */
export const CONFIG_FILE = "sclang-rpc-bridge.json";

/** Reads `file`; a missing file or key takes the default. The file is never written. */
export function readConfig(file: string): Config {
  let stored: { [key: string]: unknown } = {};
  if (existsSync(file)) {
    try {
      stored = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : error}`);
    }
  }
  const sclang = stored.sclang ?? DEFAULT_SCLANG;
  const wsPort = stored.wsPort ?? DEFAULT_WS_PORT;
  if (typeof sclang !== "string" || !parseAddress(sclang)) throw new Error(`${file}: sclang must be "host:port"`);
  if (!Number.isInteger(wsPort)) throw new Error(`${file}: wsPort must be a port number`);
  return { sclang, wsPort: wsPort as number };
}

/** The configuration file: `file` if given, else `sclang-rpc-bridge.json` in `cwd`. */
export function configPath(file: string | undefined, cwd: string): string {
  return path.resolve(cwd, file ?? CONFIG_FILE);
}

/** The host and the port of an address such as "127.0.0.1:57120", or undefined. */
export function parseAddress(address: string): { host: string; port: number } | undefined {
  const match = /^(.+):(\d+)$/.exec(address);
  if (!match) return undefined;
  const port = Number(match[2]);
  return port > 0 && port < 65536 ? { host: match[1], port } : undefined;
}
