import type { Bridge } from "./bridge.ts";

/** Writes to `log`, one line at a time, what `bridge` does, for sclang at the UDP address `sclang`. */
export function logBridge(
  bridge: Bridge,
  sclang: string,
  log: (line: string) => void,
): void {
  log(
    `bridge: waiting for a client on ws://127.0.0.1:${bridge.wsPort}, for sclang at UDP ${sclang}`,
  );
  const messages = {
    "client-connected": "client connected",
    "client-closed": "client closed",
    unreachable: `no sclang listens at ${sclang}`,
  };
  bridge.onEvent((event) => {
    log(`bridge: ${messages[event.kind]}`);
  });
}
