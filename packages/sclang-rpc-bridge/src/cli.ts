#!/usr/bin/env node
import path from "node:path";
import { bridgeOptions, startBridge, type Bridge, type BridgeEvent } from "./bridge.ts";
import { buildPlugin } from "./build.ts";
import { parseCommand, USAGE, type Command } from "./command.ts";
import { readSettings } from "./config.ts";
import { startDev } from "./dev.ts";
import { buildLibrary } from "./library.ts";
import { runSclang } from "./sclang.ts";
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

/** What the bridge says about `event`, as the Rust bridge of the app says it. */
function describe(event: BridgeEvent, settings: Settings): string {
  switch (event.kind) {
    case "client-connected":
      return "client connected";
    case "client-closed":
      return "client closed";
    case "unreachable":
      return `no sclang listens at ${settings.sclang}`;
    case "lsp-connected":
      return "sclang connected the language server";
    case "lsp-closed":
      return "the connection of the language server closed";
    case "lsp-invalid":
      return `the language server sent ${event.what}`;
    case "lsp-refused":
      return "closed a second connection of the language server, while sclang is connected";
    case "lsp-accept-failed":
      return `cannot accept a connection of the language server: ${event.error}`;
  }
}

/** Writes what the bridge does to the terminal. */
function logBridge(bridge: Bridge, settings: Settings) {
  console.log(`bridge: waiting for a client on ws://127.0.0.1:${settings.rpcPort}, for sclang at UDP ${settings.sclang}`);
  if (bridge.lspPort !== undefined) console.log(`lsp: waiting for sclang on 127.0.0.1:${bridge.lspPort}, for the language server`);
  else if (bridge.lspError) console.log(`lsp: port ${settings.lsp.port} is busy: the language server stays off (${bridge.lspError})`);
  else console.log("lsp: off in plugin.config.ts");
  bridge.onEvent((event) => console.log(`bridge: ${describe(event, settings)}`));
}

const cwd = process.cwd();

/** Runs `command` in the current folder. */
async function run(command: Command) {
  if (command.name === "help") {
    console.log(USAGE);
  } else if (command.name === "dev") {
    const dev = await startDev(cwd, command.bridge, logBridge);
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
      const bridge = await startBridge(bridgeOptions(settings));
      logBridge(bridge, settings);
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
