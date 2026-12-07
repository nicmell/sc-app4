import { connectSclang, createSclangService } from "sclang-rpc";
import { appendOutput, appendStdio } from "./output";

// The connection starts once per page: a hot update of this module would open a second WebSocket.
import.meta.webpackHot?.decline();

export type { Status } from "sclang-rpc";

/** The connection of the page to sclang, through the bridge of the Tauri app or of the dev server. */
export const connection = connectSclang(window.__SCLANG_RPC__);

connection.onStdio(appendStdio);

/** The SclangService of the plugins, which the SclangRpcProvider at the root of the page gives them. */
export const pluginService = createSclangService(connection);

export const onStatus = connection.onStatus;

export const onClient = connection.onClient;

/** Evaluates `code` in sclang: it writes the code and a form feed to the stdin of sclang, as SC IDE does. */
export function evaluate(code: string) {
  try {
    // interpretPrintCmdLine posts the result or the error, which comes back in the output.
    connection.sendStdin(`${code}\f`);
    connection.greet();
  } catch (error) {
    appendOutput(`ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

/**
 * Runs thisProcess.stop, like Cmd+. in SC IDE. It goes to stdin silently, as in SC IDE, so it runs after the code that
 * waits there.
 */
export function stop() {
  try {
    connection.sendStdin("thisProcess.stop\x1b");
  } catch {
    // A closed connection stops nothing.
  }
}
