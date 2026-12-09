import { connectSclang, createSclangService, errorMessage } from "sclang-rpc";

import { appendOutput } from "./output.ts";

// The connection starts once per page: a hot update of this module would open a second WebSocket.
import.meta.webpackHot?.decline();

export type { Status } from "sclang-rpc";

/** The connection of the page to sclang, through the bridge of the Tauri app or of the dev server. */
export const connection = connectSclang(globalThis.__SCLANG_RPC__);

/** The SclangService of the plugins, which the SclangRpcProvider at the root of the page gives them. */
export const pluginService = createSclangService(connection);

export const onStatus = connection.onStatus;

export const onClient = connection.onClient;

/** Evaluates `code` in sclang and writes the result, or the error, to the output. */
export async function evaluate(code: string): Promise<void> {
  const current = connection.current();
  if (!current) {
    appendOutput("ERROR: sclang is not connected\n");
    return;
  }
  try {
    const { ref } = await current.request("eval", { code });
    appendOutput(`-> ${ref.string}\n`);
    connection.greet();
  } catch (error) {
    const message = errorMessage(error);
    appendOutput(
      `${message.startsWith("ERROR") ? message : `ERROR: ${message}`}\n`,
    );
  }
}

/** Runs thisProcess.stop, like Cmd+. in SC IDE. */
export async function stop(): Promise<void> {
  try {
    await connection
      .current()
      ?.request("eval", { code: "thisProcess.stop; nil" });
  } catch {
    // Best effort, as a key press: the user presses Cmd+. again.
  }
}
