/** The settings of a bridge: the UDP address of sclang and the port of the WebSocket on 127.0.0.1. */
export interface Settings {
  sclang: string;
  wsPort: number;
}

export const DEFAULT_SETTINGS: Settings = { sclang: "127.0.0.1:57120", wsPort: 57131 };

// A string, not a Symbol: the CLI and rsbuild.config.ts can load two copies of this module, from src and from dist.
/** The name under which the Rsbuild plugin of a plugin exposes its Settings to the CLI, with `api.expose`. */
export const SETTINGS = "sclang-rpc-bridge:settings";

/** `settings` with the defaults for the missing keys. Throws on an address or a port that is not valid. */
export function resolveSettings(settings: Partial<Settings> = {}): Settings {
  const { sclang = DEFAULT_SETTINGS.sclang, wsPort = DEFAULT_SETTINGS.wsPort } = settings;
  if (typeof sclang !== "string" || !parseAddress(sclang)) throw new Error(`sclang must be "host:port", not ${JSON.stringify(sclang)}`);
  if (!Number.isInteger(wsPort) || wsPort < 1 || wsPort > 65535) throw new Error(`wsPort must be a port number, not ${JSON.stringify(wsPort)}`);
  return { sclang, wsPort };
}

/** The host and the port of an address such as "127.0.0.1:57120", or undefined. */
export function parseAddress(address: string): { host: string; port: number } | undefined {
  const match = /^(.+):(\d+)$/.exec(address);
  if (!match) return undefined;
  const port = Number(match[2]);
  return port > 0 && port < 65536 ? { host: match[1], port } : undefined;
}
