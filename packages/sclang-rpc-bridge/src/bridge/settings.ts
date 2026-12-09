/** The settings of a bridge: the UDP address of sclang and the port of the WebSocket on 127.0.0.1. */
export interface Settings {
  sclang: string;
  wsPort: number;
}

export const DEFAULT_SETTINGS: Settings = {
  sclang: "127.0.0.1:57120",
  wsPort: 57131,
};

/** `settings` with the defaults for the missing keys. Throws on an address or a port that is not valid. */
export function resolveSettings(settings: Partial<Settings> = {}): Settings {
  const { sclang = DEFAULT_SETTINGS.sclang, wsPort = DEFAULT_SETTINGS.wsPort } =
    settings;
  parseAddress(sclang);
  if (!Number.isInteger(wsPort) || wsPort < 1 || wsPort > 65535)
    throw new Error(
      `wsPort must be a port number, not ${JSON.stringify(wsPort)}`,
    );
  return { sclang, wsPort };
}

/** The host and the port of an address such as "127.0.0.1:57120". Throws on an address that is not valid. */
export function parseAddress(address: string): { host: string; port: number } {
  const match =
    typeof address === "string" ? /^(.+):(\d+)$/.exec(address) : null;
  const port = Number(match?.[2]);
  if (!match || !(port > 0 && port < 65536))
    throw new Error(
      `sclang must be "host:port", not ${JSON.stringify(address)}`,
    );
  return { host: match[1], port };
}
