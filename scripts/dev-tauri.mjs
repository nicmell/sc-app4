// The dev processes of npm run tauri dev: the dev server of the app on port 1420, and a watch build of the library of
// the example plugin into the plugins folder of SC_APP_DIR, which the script tauri sets to appdir.
// Stops both when one of them exits, or on SIGINT and SIGTERM.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";

const appDir = process.env.SC_APP_DIR || path.resolve("appdir");
const library = ["--prefix", "plugins/example", "run", "build:app", "--", "--app-dir", appDir];

// The app lists its plugins folder once, at its start: the first build ends before the dev server answers.
const first = spawnSync("npm", library, { stdio: "inherit" });
if (first.status !== 0) process.exit(first.status ?? 1);

const servers = [
  // rsbuild dev, not npm run dev: dev:tauri built the packages already.
  ["the app", ["exec", "--", "rsbuild", "dev"]],
  ["plugins/example", [...library, "--watch"]],
].map(([name, args]) => ({ name, child: spawn("npm", args, { stdio: "inherit", detached: true }) }));

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  // Each process is the leader of its own process group: npm, then Rsbuild or the CLI under it.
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
