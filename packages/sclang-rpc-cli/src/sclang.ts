import { spawn } from "node:child_process";
import { constants } from "node:os";
import path from "node:path";

import { parseAddress } from "sclang-rpc-bridge";

import { readBridgeConfig } from "./bridge-config.ts";
import { loadPlugin } from "./plugin-config.ts";

/**
 * Runs sclang -i rpc in this terminal, for the plugin in `root`: on the UDP port of its bridge.config.json, with
 * SCLANG_RPC_PORT, the include paths of its plugin.config.ts, then `args`. It runs SCLANG, else the sclang of the PATH,
 * passes SIGINT and SIGTERM on to it, and resolves with its exit code. Rejects when sclang does not start.
 */
export async function runSclang(root: string, args: string[]): Promise<number> {
  const { includePaths } = await loadPlugin(root);
  const { port } = parseAddress(readBridgeConfig(root).sclang);
  const sclang = process.env["SCLANG"] ?? "sclang";
  const child = spawn(
    sclang,
    [
      "-i",
      "rpc",
      "-u",
      String(port),
      ...includePaths.flatMap((folder) => [
        "--include-path",
        path.join(root, folder),
      ]),
      ...args,
    ],
    {
      stdio: "inherit",
      env: { ...process.env, SCLANG_RPC_PORT: String(port) },
    },
  );
  const forward = (signal: NodeJS.Signals) => {
    child.kill(signal);
  };
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once("error", (error) => {
        reject(
          new Error(
            `cannot run ${sclang}: ${error.message}. Put sclang on the PATH, or set SCLANG to its path.`,
            { cause: error },
          ),
        );
      });
      child.once("exit", (code, signal) => {
        resolve(
          code ?? 128 + (signal === null ? 0 : constants.signals[signal]),
        );
      });
    });
  } finally {
    process.off("SIGINT", forward);
    process.off("SIGTERM", forward);
  }
}
