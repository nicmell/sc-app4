// The dev processes of yarn tauri dev: the dev server of the app on port 1420, and a watch build of the library of
// each plugin of plugins/. SC_APP_DIR/plugins/<name>, where the app reads a plugin, is a link to its library.
// Stops them all when one of them exits, or on SIGINT and SIGTERM.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";

import { linkPlugins, pluginFolders } from "./plugin-folders.ts";

import type { ChildProcess } from "node:child_process";

const appFolder = process.env["SC_APP_DIR"] ?? path.resolve("appdir");
const repository = path.resolve(".");
try {
  linkPlugins(appFolder, repository);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
const libraries = pluginFolders(repository).map((name) => ({
  name: `plugins/${name}`,
  args: ["--cwd", `plugins/${name}`, "lib"],
}));

// The app lists its plugins folder once, at its start: the first builds end before the dev server answers.
for (const { args } of libraries) {
  const first = spawnSync("yarn", args, { stdio: "inherit" });
  if (first.status !== 0) {
    process.exit(first.status ?? 1);
  }
}

const commands: [name: string, args: string[]][] = [
  // rsbuild dev, not yarn dev: dev:tauri built the packages already.
  ["the app", ["rsbuild", "dev"]],
  ...libraries.map(({ name, args }): [string, string[]] => [
    name,
    [...args, "--watch"],
  ]),
];
const servers = commands.map(([name, args]) => ({
  name,
  child: spawn("yarn", args, { stdio: "inherit", detached: true }),
}));

let stopping = false;
function stop(code: number) {
  if (stopping) {
    return;
  }
  stopping = true;
  // Each process is the leader of its own process group: yarn, then rsbuild or sclang-rpc-cli under it.
  for (const { child } of servers) {
    if (child.pid === undefined) {
      continue;
    }
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // The process group ended already.
    }
  }
  process.exitCode = code;
}

/** Stops the other processes when `child`, the process of `name`, exits. */
function stopOnExit(name: string, child: ChildProcess): void {
  child.on("exit", (code, signal) => {
    if (!stopping) {
      console.error(`${name} exited with ${signal ?? String(code)}`);
    }
    stop(code ?? 1);
  });
}

for (const { name, child } of servers) {
  stopOnExit(name, child);
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stop(0);
  });
}
