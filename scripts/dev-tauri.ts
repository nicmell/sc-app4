// The dev processes of npm run tauri dev: the dev server of the app on port 1420, and a watch build of the library of
// the example plugin. SC_APP_DIR/plugins/example, where the app reads the plugin, is a link to that library.
// Stops both when one of them exits, or on SIGINT and SIGTERM.
import { spawn, spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import path from "node:path";

import type { ChildProcess } from "node:child_process";

const appFolder = process.env["SC_APP_DIR"] ?? path.resolve("appdir");
const library = path.resolve("plugins/example/dist/lib");
const link = path.join(appFolder, "plugins", "example");

/** Points `link` at `library`. It replaces an old link, or the folder of the old --app-dir, and refuses the rest. */
function linkLibrary(): void {
  mkdirSync(path.dirname(link), { recursive: true });
  const stat = lstatSync(link, { throwIfNoEntry: false });
  if (stat === undefined) {
    symlinkSync(library, link);
    return;
  }
  if (stat.isSymbolicLink()) {
    if (readlinkSync(link) === library) {
      return;
    }
    rmSync(link);
  } else if (
    stat.isDirectory() &&
    readdirSync(link).every((name) =>
      ["index.js", "manifest.json"].includes(name),
    )
  ) {
    rmSync(link, { recursive: true });
  } else {
    console.error(
      `${link} is not a link to ${library}: move it away, then start again`,
    );
    process.exit(1);
  }
  symlinkSync(library, link);
}

linkLibrary();
const libraryArgs = ["--prefix", "plugins/example", "run", "lib"];

// The app lists its plugins folder once, at its start: the first build ends before the dev server answers.
const first = spawnSync("npm", libraryArgs, { stdio: "inherit" });
if (first.status !== 0) {
  process.exit(first.status ?? 1);
}

const commands: [name: string, args: string[]][] = [
  // rsbuild dev, not npm run dev: dev:tauri built the packages already.
  ["the app", ["exec", "--", "rsbuild", "dev"]],
  ["plugins/example", [...libraryArgs, "--", "--watch"]],
];
const servers = commands.map(([name, args]) => ({
  name,
  child: spawn("npm", args, { stdio: "inherit", detached: true }),
}));

let stopping = false;
function stop(code: number) {
  if (stopping) {
    return;
  }
  stopping = true;
  // Each process is the leader of its own process group: npm, then rsbuild or rs under it.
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
