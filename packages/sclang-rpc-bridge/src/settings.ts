/** The settings of a bridge: the UDP address of sclang, the port of the WebSocket on 127.0.0.1, and the channel of the language server. */
export interface Settings {
  sclang: string;
  port: number;
  lsp: LspSettings;
}

/** Whether the bridge opens the channel of the language server, and the TCP port on 127.0.0.1 where sclang dials it. */
export interface LspSettings {
  enabled: boolean;
  port: number;
}

/** The `bridge` of plugin.config.ts: settings whose keys can be missing, `lsp` included. */
export type BridgeConfig = Partial<Omit<Settings, "lsp">> & { lsp?: Partial<LspSettings> };

export const DEFAULT_SETTINGS: Settings = { sclang: "127.0.0.1:57120", port: 57131, lsp: { enabled: true, port: 57132 } };

const isPort = (port: unknown) => Number.isInteger(port) && (port as number) >= 1 && (port as number) <= 65535;

/** `settings` with the defaults for the missing keys. Throws on an address, a port or a key of `lsp` that is not valid. */
export function resolveSettings(settings: BridgeConfig = {}): Settings {
  const { sclang = DEFAULT_SETTINGS.sclang, port = DEFAULT_SETTINGS.port, lsp = {} } = settings;
  parseAddress(sclang);
  if (!isPort(port)) throw new Error(`port must be a port number, not ${JSON.stringify(port)}`);
  if (typeof lsp !== "object" || lsp === null || Array.isArray(lsp)) {
    throw new Error(`lsp must be an object with enabled and port, not ${JSON.stringify(lsp)}`);
  }
  const { enabled = DEFAULT_SETTINGS.lsp.enabled, port: lspPort = DEFAULT_SETTINGS.lsp.port } = lsp;
  if (typeof enabled !== "boolean") throw new Error(`lsp.enabled must be true or false, not ${JSON.stringify(enabled)}`);
  if (!isPort(lspPort)) throw new Error(`lsp.port must be a port number from 1 to 65535, not ${JSON.stringify(lspPort)}`);
  if (lspPort === port) throw new Error(`lsp.port must differ from port, ${port}`);
  return { sclang, port, lsp: { enabled, port: lspPort } };
}

/** The host and the port of an address such as "127.0.0.1:57120". Throws on an address that is not valid. */
export function parseAddress(address: string): { host: string; port: number } {
  const match = typeof address === "string" ? /^(.+):(\d+)$/.exec(address) : null;
  const port = Number(match?.[2]);
  if (!match || !(port > 0 && port < 65536)) throw new Error(`sclang must be "host:port", not ${JSON.stringify(address)}`);
  return { host: match[1], port };
}
