import { spawn } from "node:child_process";
import { parseAddress, type Config } from "./config.ts";

/** The path of sclang: SCLANG, else the sclang of SuperCollider.app. */
export const SCLANG = process.env.SCLANG ?? "/Applications/SuperCollider.app/Contents/MacOS/sclang";

/**
 * Runs sclang -i rpc on the UDP port of `config`, with SCLANG_RPC_PORT, in this terminal, and exits with
 * its code. sclang exits when its stdin closes.
 */
export function runSclang(config: Config, file: string) {
  const port = parseAddress(config.sclang)!.port;
  console.log(`sclang listens on UDP port ${port}, from ${file}`);
  const child = spawn(SCLANG, ["-i", "rpc", "-u", String(port)], {
    stdio: "inherit",
    env: { ...process.env, SCLANG_RPC_PORT: String(port) },
  });
  child.on("error", (error) => {
    console.error(`cannot run ${SCLANG}: ${error.message}`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
}
