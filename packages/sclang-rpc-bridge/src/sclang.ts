import { spawn } from "node:child_process";
import { parseAddress, type Settings } from "./settings.ts";

/** The path of sclang: SCLANG, else the sclang of SuperCollider.app. */
export const SCLANG = process.env.SCLANG ?? "/Applications/SuperCollider.app/Contents/MacOS/sclang";

/**
 * Runs sclang -i rpc on the UDP port of `settings`, with SCLANG_RPC_PORT, in this terminal, and exits with its code.
 * sclang gets SCLANG_LSP_PORT, the port of the channel of the language server, when that channel is on. sclang exits
 * when its stdin closes.
 */
export function runSclang(settings: Settings) {
  const { port } = parseAddress(settings.sclang);
  console.log(`sclang listens on UDP port ${port}`);
  const env: NodeJS.ProcessEnv = { ...process.env, SCLANG_RPC_PORT: String(port) };
  if (settings.lsp.enabled) env.SCLANG_LSP_PORT = String(settings.lsp.port);
  else delete env.SCLANG_LSP_PORT;
  const child = spawn(SCLANG, ["-i", "rpc", "-u", String(port)], { stdio: "inherit", env });
  child.on("error", (error) => {
    console.error(`cannot run ${SCLANG}: ${error.message}`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
}
