import { connectSclang, createSclangService } from "sclang-rpc";
import { appendOutput, appendStdio } from "./output";

// The connection starts once per page: a hot update of this module would open a second WebSocket.
import.meta.webpackHot?.decline();

export type { Status } from "sclang-rpc";

const bridge = window.__SCLANG_RPC__;

/** The connection of the page to sclang, through the bridge of the Tauri app or of the dev server. */
export const connection = connectSclang(bridge);

/** Whether the bridge carries the stdio of sclang: the Rust bridge of the app does, with `stdio.enabled`. */
const stdio = bridge !== undefined && "url" in bridge && bridge.stdio === true;

if (stdio) connection.on("stdio", appendStdio);

/** The SclangService of the plugins, which the SclangRpcProvider at the root of the page gives them. */
export const pluginService = createSclangService(connection);

export const onStatus = connection.onStatus;

export const onClient = connection.onClient;

/**
 * Evaluates `code` in sclang. With the stdio of sclang, it writes the code and a form feed to the stdin of sclang, as SC
 * IDE does. Without it, it calls `eval`, and writes the result, or the error, to the output.
 */
export async function evaluate(code: string) {
  const current = connection.current();
  if (!current) return appendOutput("ERROR: sclang is not connected\n");
  try {
    if (stdio) {
      // interpretPrintCmdLine posts the result or the error, which comes back as the notification stdio.
      current.sendStdin(`${code}\f`);
    } else {
      const { ref } = await current.request("eval", { code });
      appendOutput(`-> ${ref.string}\n`);
    }
    connection.greet();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    appendOutput(`${message.startsWith("ERROR") ? message : `ERROR: ${message}`}\n`);
  }
}

/**
 * Runs thisProcess.stop, like Cmd+. in SC IDE. With the stdio of sclang, it goes to stdin silently, as in SC IDE, so
 * it runs after the code that waits there.
 */
export function stop() {
  const current = connection.current();
  if (!stdio) {
    current?.request("eval", { code: "thisProcess.stop; nil" }).catch(() => {});
    return;
  }
  try {
    current?.sendStdin("thisProcess.stop\x1b");
  } catch {
    // A closed connection stops nothing, as eval does.
  }
}
