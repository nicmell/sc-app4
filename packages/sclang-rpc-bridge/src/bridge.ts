import { loadAddon } from "./native.ts";
import { parseAddress, type Settings } from "./settings.ts";

export interface BridgeOptions {
  /** The UDP address of sclang. */
  sclang: { host: string; port: number };
  /** The port of the WebSocket on 127.0.0.1. Port 0 picks a free port. */
  port: number;
  /** A folder that the bridge serves over HTTP on the same port, such as the built page of a plugin. */
  files?: string;
  /** The channel of the language server at /lsp, with the TCP port where sclang dials it. Port 0 picks a free port. */
  lsp?: { port: number };
}

/** What happens on the bridge: its kind, and its text for a log. */
export interface BridgeEvent {
  kind:
    | "client-connected"
    | "client-closed"
    | "unreachable"
    | "lsp-connected"
    | "lsp-closed"
    | "lsp-invalid"
    | "lsp-refused"
    | "lsp-accept-failed"
    | "stdio-invalid";
  text: string;
}

export interface Bridge {
  readonly port: number;
  /** The TCP port of the channel of the language server, or undefined when the channel is off. */
  readonly lspPort?: number;
  /** Why the channel of the language server is off, such as a busy port. */
  readonly lspError?: string;
  /** Adds a listener, and returns the function that removes it. */
  onEvent(listener: (event: BridgeEvent) => void): () => void;
  /** Stops the bridge. Then its ports are free, and it keeps the process alive no more. Each call gets the same promise. */
  close(): Promise<void>;
}

/** The options of a bridge with `settings`, from plugin.config.ts. */
export function bridgeOptions(settings: Settings): BridgeOptions {
  return {
    sclang: parseAddress(settings.sclang),
    port: settings.port,
    lsp: settings.lsp.enabled ? { port: settings.lsp.port } : undefined,
  };
}

/**
 * Starts the bridge of crates/bridge, through its addon, between one WebSocket client and the UDP port of sclang. With
 * `files`, the bridge also serves that folder to GET and HEAD. With `lsp`, it also opens the channel of the language
 * server at /lsp, which stays off on a busy port. Rejects on a busy port of the WebSocket, and when the host of sclang
 * does not resolve or has no IPv4 address. While it runs, the bridge keeps the process alive.
 */
export async function startBridge(options: BridgeOptions): Promise<Bridge> {
  const { host, port } = options.sclang;
  const listeners = new Set<(event: BridgeEvent) => void>();
  const native = await loadAddon().startBridge(
    {
      sclang: host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`,
      port: options.port,
      lspPort: options.lsp?.port,
      files: options.files,
    },
    (event) => {
      for (const listener of [...listeners]) listener(event as BridgeEvent);
    },
  );
  // A second close of the addon, while the first one runs, resolves before the ports are free.
  let closing: Promise<void> | undefined;
  return {
    port: native.port,
    lspPort: native.lspPort ?? undefined,
    lspError: native.lspError ?? undefined,
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => (closing ??= native.close()),
  };
}
