import { CLOSE_REPLACED, SclangClient, websocketTransport, type CloseInfo, type Info, type Transport } from "sclang-rpc";
import { appendOutput } from "./output";

// The connection starts once per page: a hot update of this module would open a second WebSocket.
import.meta.webpackHot?.decline();

export type Status =
  | { state: "connecting" }
  | { state: "ready"; info: Info }
  | { state: "sclang-gone" }
  | { state: "bridge-gone"; url: string }
  | { state: "replaced" }
  | { state: "failed"; message: string };

let status: Status = { state: "connecting" };
/** The client of the open WebSocket. */
let client: SclangClient | undefined;
/** The client while sclang answers. */
let ready: SclangClient | undefined;
const statusListeners = new Set<(status: Status) => void>();
const clientListeners = new Set<(client: SclangClient | undefined) => void>();

/** Calls `listener` with the current status and with every change, and returns the function that removes it. */
export function onStatus(listener: (status: Status) => void): () => void {
  listener(status);
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

/** Calls `listener` with the client when sclang answers hello, and with undefined when sclang stops answering. */
export function onClient(listener: (client: SclangClient | undefined) => void): () => void {
  listener(ready);
  clientListeners.add(listener);
  return () => clientListeners.delete(listener);
}

export function currentClient(): SclangClient | undefined {
  return client;
}

/** Evaluates `code` in sclang and writes the result, or the error, to the output. */
export async function evaluate(code: string) {
  const current = client;
  if (!current) return appendOutput("ERROR: sclang is not connected\n");
  try {
    const { ref } = await current.request("eval", { code });
    appendOutput(`-> ${ref.string}\n`);
    if (!ready) void greet(current);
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

function setReady(next: SclangClient | undefined) {
  if (ready === next) return;
  ready = next;
  for (const listener of [...clientListeners]) listener(next);
}

/** Asks hello, and makes the status ready when sclang answers. */
async function greet(current: SclangClient) {
  try {
    const info = await current.request("hello", undefined, { timeout: 2000 });
    if (client !== current) return;
    setStatus({ state: "ready", info });
    setReady(current);
  } catch {
    if (client === current) gone();
  }
}

function gone() {
  setStatus({ state: "sclang-gone" });
  setReady(undefined);
}

/** Connects once, and resolves when the connection closes, with the reason, or with undefined if it never opened. */
async function connectOnce(url: string): Promise<CloseInfo | undefined> {
  let transport: Transport;
  try {
    transport = await websocketTransport(url);
  } catch {
    return undefined;
  }
  const closed = new Promise<CloseInfo>((resolve) => transport.onClose(resolve));
  const next = new SclangClient(transport);
  client = next;
  next.on("unreachable", () => {
    if (client === next) gone();
  });
  void greet(next);
  const reason = await closed;
  if (client === next) {
    client = undefined;
    setReady(undefined);
  }
  return reason;
}

async function run(url: string) {
  for (;;) {
    const reason = await connectOnce(url);
    if (reason?.code === CLOSE_REPLACED) return setStatus({ state: "replaced" });
    setStatus({ state: "bridge-gone", url });
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

const bridge = window.__SCLANG_RPC__;
if (!bridge) setStatus({ state: "failed", message: "the page knows no bridge" });
else if ("error" in bridge) setStatus({ state: "failed", message: bridge.error });
else void run(bridge.url);
