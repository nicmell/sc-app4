import { parseArgs } from "node:util";

import { startBridge } from "./bridge.ts";
import { logBridge } from "./log.ts";
import { DEFAULT_SETTINGS, parseAddress, resolveSettings } from "./settings.ts";

import type { Settings } from "./settings.ts";

const USAGE = `usage: npm run dev -- [--sclang <host:port>] [--ws-port <port>]

Runs the bridge alone, between one WebSocket client on 127.0.0.1 and the UDP port of sclang.

  --sclang <host:port>  the UDP address of sclang, ${DEFAULT_SETTINGS.sclang} by default
  --ws-port <port>      the port of the WebSocket, ${DEFAULT_SETTINGS.wsPort} by default`;

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** The settings of the flags in `args`. Throws on a flag that it does not know, and on a value that is not valid. */
function parseSettings(args: string[]): Settings {
  const { values } = parseArgs({
    args,
    options: { sclang: { type: "string" }, "ws-port": { type: "string" } },
  });
  const port = values["ws-port"];
  if (port !== undefined && !/^\d+$/u.test(port)) {
    throw new Error(
      `--ws-port must be a port number, not ${JSON.stringify(port)}`,
    );
  }
  return resolveSettings({
    sclang: values.sclang,
    wsPort: port === undefined ? undefined : Number(port),
  });
}

let settings: Settings;
try {
  settings = parseSettings(process.argv.slice(2));
} catch (error) {
  console.error(`${message(error)}\n\n${USAGE}`);
  process.exit(2);
}

try {
  const bridge = await startBridge({
    sclang: parseAddress(settings.sclang),
    wsPort: settings.wsPort,
  });
  logBridge(bridge, settings.sclang, console.log);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => void bridge.close().then(() => process.exit(0)));
  }
} catch (error) {
  console.error(message(error));
  process.exit(1);
}
