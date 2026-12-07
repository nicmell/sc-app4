#!/usr/bin/env node
import { fstatSync } from "node:fs";
import path from "node:path";
import type { Bridge } from "./bridge.ts";
import { buildPlugin } from "./build.ts";
import { parseCommand, USAGE, type Command } from "./command.ts";
import { startDev } from "./dev.ts";
import { buildLibrary } from "./library.ts";
import { SCLANG } from "./sclang.ts";
import type { Settings } from "./settings.ts";

let command: Command;
try {
  command = parseCommand(process.argv.slice(2));
} catch (error) {
  console.error(`${error instanceof Error ? error.message : error}\n\n${USAGE}`);
  process.exit(2);
}

/** Runs `close` on SIGINT or SIGTERM, then exits. */
function closeOnSignal(close: () => Promise<void>) {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => void close().then(() => process.exit(0)));
  }
}

/** Writes what the bridge does to the terminal. */
function logBridge(bridge: Bridge, settings: Settings) {
  console.log(`bridge: waiting for a client on ws://127.0.0.1:${settings.port}, for sclang ${SCLANG} at UDP ${settings.sclang}`);
  if (bridge.lspPort !== undefined) console.log(`lsp: waiting for sclang on 127.0.0.1:${bridge.lspPort}, for the language server`);
  else if (bridge.lspError) console.log(`lsp: port ${settings.lsp.port} is busy: the language server stays off (${bridge.lspError})`);
  else console.log("lsp: off in plugin.config.ts");
  bridge.onEvent((event) => console.log(`bridge: ${event.text}`));
}

/** Whether stdin is a terminal, a pipe or a socket, which dev writes to sclang. */
function stdinForSclang(): boolean {
  if (process.stdin.isTTY) return true;
  try {
    const stat = fstatSync(0);
    return stat.isFIFO() || stat.isSocket();
  } catch {
    return false;
  }
}

const cwd = process.cwd();

/** Runs `command` in the current folder. */
async function run(command: Command) {
  if (command.name === "help") {
    console.log(USAGE);
  } else if (command.name === "dev") {
    let current: Bridge | undefined;
    const dev = await startDev(cwd, command.bridge, (bridge, settings) => {
      current = bridge;
      logBridge(bridge, settings);
    });
    // Rsbuild stops its dev server at the end of stdin, once something reads it: a stdin of /dev/null stays unread.
    if (command.bridge && stdinForSclang()) process.stdin.on("data", (bytes: Buffer) => current?.writeStdin(bytes));
    closeOnSignal(() => dev.close());
  } else if (command.name === "build") {
    const built = await buildPlugin(cwd, { server: command.server });
    console.log(`frontend: ${built.frontend}`);
    if (built.server) console.log(`server: start it with node ${path.relative(cwd, built.server)}`);
  } else {
    const library = await buildLibrary(cwd, { watch: command.watch });
    console.log(`library: ${library.outDir}${command.watch ? ", while the CLI watches the files of the plugin" : ""}`);
    if (command.watch) closeOnSignal(() => library.close());
  }
}

try {
  await run(command);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
