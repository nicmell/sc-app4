import { copyFileSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";

/** The Node addon of crates/bridge-node, which `npm run build:native` puts there. */
export const ADDON = path.join(import.meta.dirname, "../native/sclang-bridge.node");

/** Copies the addon `from` to `to`, through a new file. */
export function copyAddon(from: string, to: string) {
  mkdirSync(path.dirname(to), { recursive: true });
  // Measured: after a copy over a dylib that a running process loaded, macOS kills each process that loads the path.
  copyFileSync(from, `${to}.tmp`);
  renameSync(`${to}.tmp`, to);
}

/** The options of the addon. */
export interface NativeOptions {
  /** The UDP address of sclang, such as "127.0.0.1:57120" or "[::1]:57120". */
  sclang: string;
  /** The path of sclang, which the bridge starts when a client connects. */
  sclangPath: string;
  /** Whether the output of sclang also goes to the stdout and the stderr of the process. */
  echo: boolean;
  /** The port of the WebSocket on 127.0.0.1. Port 0 picks a free port. */
  port: number;
  /** The port on 127.0.0.1 where sclang dials the channel of the language server. Port 0 picks a free port. */
  lspPort?: number;
  /** A folder that the bridge serves to GET and HEAD. */
  files?: string;
}

/** An event of the bridge: its kind, and its text for a log. */
export interface NativeEvent {
  kind: string;
  text: string;
}

/** A running bridge of the addon. */
export interface NativeBridge {
  readonly port: number;
  readonly lspPort: number | null;
  readonly lspError: string | null;
  /** Writes `bytes` to the stdin of the sclang that runs. */
  writeStdin(bytes: Buffer): void;
  /** Stops the bridge and its sclang, then lets the process exit. */
  close(): Promise<void>;
}

interface Addon {
  startBridge(options: NativeOptions, onEvent: (event: NativeEvent) => void): Promise<NativeBridge>;
}

let addon: Addon | undefined;

/** The addon, which the first call loads. */
export function loadAddon(): Addon {
  if (!addon) {
    const module = { exports: {} as Addon };
    process.dlopen(module, ADDON);
    addon = module.exports;
  }
  return addon;
}
