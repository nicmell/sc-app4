import { existsSync } from "node:fs";
import path from "node:path";
import { loadConfig } from "@rsbuild/core";

/** The settings of a bridge: the UDP address of sclang and the port of the WebSocket on 127.0.0.1. */
export interface Settings {
  sclang: string;
  wsPort: number;
}

export const DEFAULT_SETTINGS: Settings = { sclang: "127.0.0.1:57120", wsPort: 57131 };

/** The configuration file of a plugin, at its root. Its `bridge` holds the settings of the bridge. */
export const PLUGIN_CONFIG = "plugin.config.ts";

/** `settings` with the defaults for the missing keys. Throws on an address or a port that is not valid. */
export function resolveSettings(settings: Partial<Settings> = {}): Settings {
  const { sclang = DEFAULT_SETTINGS.sclang, wsPort = DEFAULT_SETTINGS.wsPort } = settings;
  if (typeof sclang !== "string" || !parseAddress(sclang)) throw new Error(`sclang must be "host:port", not ${JSON.stringify(sclang)}`);
  if (!Number.isInteger(wsPort) || wsPort < 1 || wsPort > 65535) throw new Error(`wsPort must be a port number, not ${JSON.stringify(wsPort)}`);
  return { sclang, wsPort };
}

/**
 * The settings in the `bridge` of `config`, the default export of the plugin.config.ts `file`. Throws with the path of
 * the file, on a setting that is not valid and on the old key `dev`.
 */
export function settingsOf(config: { bridge?: Partial<Settings> }, file: string): Settings {
  // An old configuration with dev would get the default port, without a word.
  if ("dev" in config) throw new Error(`${file}: dev is now bridge`);
  try {
    return resolveSettings(config.bridge);
  } catch (error) {
    throw new Error(`${file}: bridge.${error instanceof Error ? error.message : error}`);
  }
}

/** The settings in the `bridge` of the plugin.config.ts of `root`. Without that file, the defaults. */
export async function readSettings(root: string): Promise<Settings> {
  const file = path.join(root, PLUGIN_CONFIG);
  if (!existsSync(file)) return resolveSettings();
  const { content } = await loadConfig<{ bridge?: Partial<Settings> }>({ cwd: root, path: file });
  return settingsOf(content, file);
}

/** The host and the port of an address such as "127.0.0.1:57120", or undefined. */
export function parseAddress(address: string): { host: string; port: number } | undefined {
  const match = /^(.+):(\d+)$/.exec(address);
  if (!match) return undefined;
  const port = Number(match[2]);
  return port > 0 && port < 65536 ? { host: match[1], port } : undefined;
}
