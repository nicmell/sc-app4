import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { Listeners } from "sclang-rpc";

import { appendOutput } from "./output.ts";
import { outputEvents } from "./sclang-events.ts";

import type { SclangEvent, SclangState, Started } from "./sclang-events.ts";

// The start runs once per page: a hot update of this module would stop sclang and start it again.
import.meta.webpackHot?.decline();

let state: SclangState = isTauri()
  ? { state: "starting" }
  : { state: "outside" };
const listeners = new Listeners<SclangState>();

function setState(next: SclangState) {
  state = next;
  listeners.emit(next);
}

/**
 * The start of sclang, once per page: inside Tauri, the command start_sclang, which stops the sclang that runs and
 * starts a new one with the include paths of the plugins. Its output goes to the output panel. The promise resolves
 * with the answer of the command, or with undefined when the command fails and outside Tauri.
 */
export const started: Promise<Started | undefined> = (async () => {
  if (state.state === "outside") {
    return undefined;
  }
  const channel = new Channel<SclangEvent>(
    outputEvents(appendOutput, (code) => {
      setState({ state: "exited", code });
    }),
  );
  try {
    const answer = await invoke<Started>("start_sclang", { onEvent: channel });
    // The channel may have set another state during the command: tsc keeps the narrowing of state across the await.
    if (sclangState().state === "starting") {
      setState({ state: "running" });
    }
    return answer;
  } catch (error) {
    appendOutput(`ERROR: cannot start sclang: ${String(error)}\n`);
    setState({ state: "failed", message: String(error) });
    return undefined;
  }
})();

/** The state of sclang now. */
export function sclangState(): SclangState {
  return state;
}

/** Calls `listener` with the state of sclang now and after every change, and returns the function that removes it. */
export function onSclangState(
  listener: (state: SclangState) => void,
): () => void {
  listener(state);
  return listeners.add(listener);
}
