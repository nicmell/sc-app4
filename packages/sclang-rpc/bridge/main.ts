// The bridge between a WebSocket client and the UDP port of sclang: node bridge/main.ts [--config <file>].
import { configPath, loadConfig, parseAddress } from "../scripts/config.ts";
import { startBridge, type BridgeEvent } from "./bridge.ts";

const file = configPath();
const config = loadConfig(file);
const sclang = parseAddress(config.sclang);
if (!sclang) throw new Error(`${file}: sclang must be "host:port"`);

const bridge = await startBridge({ sclang, wsPort: config.wsPort, token: config.token });
console.log(`waiting for a client on ws://127.0.0.1:${config.wsPort}, for sclang at UDP ${config.sclang}, from ${file}`);

const messages: { [K in BridgeEvent["kind"]]: string } = {
  "client-connected": "client connected",
  "client-closed": "client closed",
  "client-rejected": "client rejected",
  unreachable: `no sclang listens at ${config.sclang}`,
};
bridge.onEvent((event) => console.log(event.kind === "client-rejected" ? `${messages[event.kind]}: ${event.reason}` : messages[event.kind]));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void bridge.close().then(() => process.exit(0));
  });
}
