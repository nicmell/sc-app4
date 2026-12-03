import { CLOSE_REPLACED, CLOSE_SCLANG_GONE, SclangClient, websocketTransport, type CloseInfo, type Info, type Transport } from "sclang-rpc";
import { appendOutput } from "./output";

export type Status =
  | { state: "connecting" }
  | { state: "ready"; info: Info }
  | { state: "sclang-gone" }
  | { state: "bridge-gone"; url: string }
  | { state: "replaced" }
  | { state: "failed"; message: string };

let status: Status = { state: "connecting" };
let client: SclangClient | undefined;
const statusListeners = new Set<(status: Status) => void>();
const clientListeners = new Set<(client: SclangClient | undefined) => void>();

/** Calls `listener` with the current status and with every change, and returns the function that removes it. */
export function onStatus(listener: (status: Status) => void): () => void {
  listener(status);
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

/** Calls `listener` with the client of every new connection, and with undefined when it closes. */
export function onClient(listener: (client: SclangClient | undefined) => void): () => void {
  listener(client);
  clientListeners.add(listener);
  return () => clientListeners.delete(listener);
}

export function currentClient(): SclangClient | undefined {
  return client;
}

/** Evaluates `code` in sclang and writes the result, or the error, to the output. */
export async function evaluate(code: string) {
  if (!client) return appendOutput("ERROR: sclang is not connected\n");
  try {
    const { ref } = await client.request("eval", { code }, { timeout: Infinity });
    appendOutput(`-> ${ref.string}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    appendOutput(`${message.startsWith("ERROR") ? message : `ERROR: ${message}`}\n`);
  }
}

/** Runs thisProcess.stop, like Cmd+. in SC IDE. */
export function stop() {
  client?.request("eval", { code: "thisProcess.stop; nil" }).catch(() => {});
}

function setStatus(next: Status) {
  status = next;
  for (const listener of [...statusListeners]) listener(next);
}

function setClient(next: SclangClient | undefined) {
  client = next;
  for (const listener of [...clientListeners]) listener(next);
}

/** Connects once, and resolves when the connection closes, with the reason, or with undefined if it never opened. */
async function connectOnce(url: string, token: string): Promise<CloseInfo | undefined> {
  let transport: Transport;
  try {
    transport = await websocketTransport(`${url}/?token=${encodeURIComponent(token)}`);
  } catch {
    return undefined;
  }
  const closed = new Promise<CloseInfo>((resolve) => transport.onClose(resolve));
  const next = new SclangClient(transport, { token });
  try {
    const info = await next.request("hello");
    setClient(next);
    setStatus({ state: "ready", info });
  } catch {
    // A connection that closes before hello says why in its close event.
  }
  const reason = await closed;
  if (client === next) setClient(undefined);
  return reason;
}

async function run(url: string, token: string) {
  for (;;) {
    const reason = await connectOnce(url, token);
    if (reason?.code === CLOSE_REPLACED) return setStatus({ state: "replaced" });
    setStatus(reason?.code === CLOSE_SCLANG_GONE ? { state: "sclang-gone" } : { state: "bridge-gone", url });
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

const bridge = window.__SCLANG_RPC__;
if (!bridge) setStatus({ state: "failed", message: "the page knows no bridge" });
else if ("error" in bridge) setStatus({ state: "failed", message: bridge.error });
else void run(bridge.url, bridge.token);
