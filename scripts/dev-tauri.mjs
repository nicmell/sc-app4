// The dev servers of npm run tauri dev: the app on port 1420, and the example plugin on port 3001 without its
// bridge, since the app has its own.
// Stops both when one of them exits, or on SIGINT and SIGTERM.
import { spawn } from "node:child_process";

const servers = [
  // rsbuild dev, not npm run dev: dev:tauri built the packages already.
  ["the app", ["exec", "--", "rsbuild", "dev"]],
  ["plugins/example", ["--prefix", "plugins/example", "run", "dev", "--", "--no-bridge"]],
].map(([name, args]) => ({ name, child: spawn("npm", args, { stdio: "inherit", detached: true }) }));

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  // Each server is the leader of its own process group: npm, then Rsbuild under it.
  for (const { child } of servers) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
  }
  process.exitCode = code;
}

for (const { name, child } of servers) {
  child.on("exit", (code, signal) => {
    if (!stopping) console.error(`${name} exited with ${signal ?? code}`);
    stop(code ?? 1);
  });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));
