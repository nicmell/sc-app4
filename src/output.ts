const LIMIT = 200_000;

let text = "";
const listeners = new Set<(text: string) => void>();

/** Adds `line` to the output, which keeps its last 200 000 characters. */
export function appendOutput(line: string) {
  text = (text + line).slice(-LIMIT);
  for (const listener of [...listeners]) {
    listener(text);
  }
}

/** Calls `listener` with the whole output now and after every change, and returns the function that removes it. */
export function onOutput(listener: (text: string) => void): () => void {
  listener(text);
  listeners.add(listener);
  return () => listeners.delete(listener);
}
