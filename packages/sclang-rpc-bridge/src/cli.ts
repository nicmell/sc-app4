#!/usr/bin/env node
import path from "node:path";
import { startBridge, type Bridge } from "./bridge/bridge.ts";
import { logBridge } from "./bridge/log.ts";
import { parseAddress, type Settings } from "./bridge/settings.ts";
import { buildPlugin } from "./build.ts";
import { parseCommand, USAGE, type Command } from "./command.ts";
import { readSettings } from "./rstack/config.ts";
import { startDev } from "./dev.ts";
import { buildLibrary } from "./library.ts";
import { runSclang } from "./sclang.ts";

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
const logToTerminal = (bridge: Bridge, settings: Settings) => logBridge(bridge, settings.sclang, console.log);

const cwd = process.cwd();

/** Runs `command` in the current folder. */
async function run(command: Command) {
  if (command.name === "help") {
    console.log(USAGE);
  } else if (command.name === "dev") {
    const dev = await startDev(cwd, command.bridge, logToTerminal);
    closeOnSignal(() => dev.close());
  } else if (command.name === "build") {
    const built = await buildPlugin(cwd, { server: command.server });
    console.log(`frontend: ${built.frontend}`);
    if (built.server) console.log(`server: start it with node ${path.relative(cwd, built.server)}`);
  } else if (command.name === "lib") {
    const library = await buildLibrary(cwd, { watch: command.watch });
    console.log(`library: ${library.outDir}${command.watch ? ", while the CLI watches the files of the plugin" : ""}`);
    if (command.watch) closeOnSignal(() => library.close());
  } else {
    const settings = await readSettings(cwd);
    if (command.name === "sclang") {
      runSclang(settings);
    } else {
      const bridge = await startBridge({ sclang: parseAddress(settings.sclang), wsPort: settings.wsPort });
      logToTerminal(bridge, settings);
      closeOnSignal(() => bridge.close());
    }
  }
}

try {
  await run(command);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
