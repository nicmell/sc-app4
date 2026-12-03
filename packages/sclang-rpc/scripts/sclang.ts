// Starts sclang -i tauri, which connects to the bridge of the configuration:
// node scripts/sclang.ts [--config <file>]. SCLANG overrides the path of sclang.
import { spawn } from "node:child_process";
import { configPath, loadConfig, parseAddress } from "./config.ts";

const file = configPath();
const config = loadConfig(file);
const address = parseAddress(config.sclang);
if (!address) throw new Error(`${file}: sclang must be "host:port"`);
const sclang = process.env.SCLANG ?? "/Applications/SuperCollider.app/Contents/MacOS/sclang";

console.log(`sclang connects to the bridge at ${config.sclang}, from ${file}`);
const child = spawn(sclang, ["-i", "tauri"], {
  stdio: "inherit",
  env: { ...process.env, TAURI_IPC_HOST: address.host, TAURI_IPC_PORT: String(address.port), TAURI_IPC_TOKEN: config.token },
});
child.on("error", (error) => {
  console.error(`cannot run ${sclang}: ${error.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
