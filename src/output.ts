const LIMIT = 200_000;

let text = "";
const listeners = new Set<(text: string) => void>();

/** Adds `line` to the output, which keeps its last 200 000 characters. */
export function appendOutput(line: string) {
  text = (text + line).slice(-LIMIT);
  for (const listener of [...listeners]) listener(text);
}

/** Calls `listener` with the whole output now and after every change, and returns the function that removes it. */
export function onOutput(listener: (text: string) => void): () => void {
  listener(text);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let lastSeq = -1;
let pending = "";
let flushing = false;

/**
 * Adds the text of a notification `stdio` of the bridge to the output, unless its `seq` is not above the last one: each
 * new WebSocket brings the ring of the bridge again. The texts of one frame make one change of the output.
 */
export function appendStdio({ seq, text: chunk }: { seq: number; text: string }) {
  if (seq <= lastSeq) return;
  lastSeq = seq;
  pending = (pending + chunk).slice(-LIMIT);
  if (flushing) return;
  flushing = true;
  const flush = () => {
    flushing = false;
    const texts = pending;
    pending = "";
    appendOutput(texts);
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(flush);
  else setTimeout(flush, 16);
}
