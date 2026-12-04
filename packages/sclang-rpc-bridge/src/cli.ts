#!/usr/bin/env node
import { startBridge, type BridgeEvent } from "./bridge.ts";
import { parseCommand, USAGE, type Command } from "./command.ts";
import { configPath, parseAddress, readConfig } from "./config.ts";
import { startDev } from "./dev.ts";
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

function logEvents(bridge: { onEvent(listener: (event: BridgeEvent) => void): () => void }, sclang: string) {
  const messages: { [K in BridgeEvent["kind"]]: string } = {
    "client-connected": "client connected",
    "client-closed": "client closed",
    unreachable: `no sclang listens at ${sclang}`,
  };
  bridge.onEvent((event) => console.log(`bridge: ${messages[event.kind]}`));
}

if (command.name === "help") {
  console.log(USAGE);
} else {
  const file = configPath(command.config, process.cwd());
  const config = readConfig(file);
  const waiting = `bridge: waiting for a client on ws://127.0.0.1:${config.wsPort}, for sclang at UDP ${config.sclang}, from ${file}`;
  if (command.name === "sclang") {
    runSclang(config, file);
  } else if (command.name === "bridge") {
    const bridge = await startBridge({ sclang: parseAddress(config.sclang)!, wsPort: config.wsPort });
    console.log(waiting);
    logEvents(bridge, config.sclang);
    closeOnSignal(() => bridge.close());
  } else {
    const dev = await startDev(process.cwd(), config, command.bridge);
    if (dev.bridge) {
      console.log(waiting);
      logEvents(dev.bridge, config.sclang);
    }
    closeOnSignal(() => dev.close());
  }
}
