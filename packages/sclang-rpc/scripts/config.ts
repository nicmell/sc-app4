import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The configuration of a bridge: the UDP address of sclang, the port of the WebSocket and the token. */
export interface Config {
  sclang: string;
  wsPort: number;
  token: string;
}

export const DEFAULT_SCLANG = "127.0.0.1:57120";

/** The default of `sclang` while sclang connected to the bridge over TCP. Loading replaces it. */
export const TCP_DEFAULT_SCLANG = "127.0.0.1:57130";
export const DEFAULT_WS_PORT = 57131;

/** The file that the scripts of the package use when nothing else names one. */
export const DEV_CONFIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.dev.json");

/** The configuration file: `--config <file>`, else `SCLANG_RPC_CONFIG`, else `DEV_CONFIG`. */
export function configPath(args: string[] = process.argv.slice(2)): string {
  const flag = args.indexOf("--config");
  if (flag >= 0 && args[flag + 1]) return path.resolve(args[flag + 1]);
  return process.env.SCLANG_RPC_CONFIG ? path.resolve(process.env.SCLANG_RPC_CONFIG) : DEV_CONFIG;
}

/**
 * Reads `file`, and writes back the missing keys with their defaults and a random token. Other keys
 * stay, and `TCP_DEFAULT_SCLANG` becomes `DEFAULT_SCLANG`.
 */
export function loadConfig(file: string): Config {
  let stored: { [key: string]: unknown } = {};
  if (existsSync(file)) {
    try {
      stored = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : error}`);
    }
  }
  const config = {
    ...stored,
    sclang: stored.sclang === undefined || stored.sclang === TCP_DEFAULT_SCLANG ? DEFAULT_SCLANG : stored.sclang,
    wsPort: stored.wsPort ?? DEFAULT_WS_PORT,
    token: stored.token ?? randomBytes(16).toString("hex"),
  };
  if (typeof config.sclang !== "string" || !parseAddress(config.sclang)) throw new Error(`${file}: sclang must be "host:port"`);
  if (!Number.isInteger(config.wsPort)) throw new Error(`${file}: wsPort must be a port number`);
  if (typeof config.token !== "string" || config.token === "") throw new Error(`${file}: token must be a string`);
  if (JSON.stringify(config) !== JSON.stringify(stored)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  }
  return config as Config;
}

/** The host and the port of an address such as "127.0.0.1:57130", or undefined. */
export function parseAddress(address: string): { host: string; port: number } | undefined {
  const match = /^(.+):(\d+)$/.exec(address);
  if (!match) return undefined;
  const port = Number(match[2]);
  return port > 0 && port < 65536 ? { host: match[1], port } : undefined;
}
