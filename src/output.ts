import { Listeners } from "sclang-rpc";

const LIMIT = 200_000;

let text = "";
const listeners = new Listeners<string>();

/** Adds `line` to the output, which keeps its last 200 000 characters. */
export function appendOutput(line: string): void {
  text = (text + line).slice(-LIMIT);
  listeners.emit(text);
}

/** Empties the output. */
export function clearOutput(): void {
  text = "";
  listeners.emit(text);
}

/** Calls `listener` with the whole output now and after every change, and returns the function that removes it. */
export function onOutput(listener: (text: string) => void): () => void {
  listener(text);
  return listeners.add(listener);
}
