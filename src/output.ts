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

let lastRing: number | undefined;
let lastSeq = -1;
// A string that grew by each chunk and kept its last LIMIT characters took 2.9 s for 150,000 chunks in one frame.
let pending: string[] = [];
let pendingLength = 0;
let flushing = false;

/**
 * Adds the text of a chunk of `/stdio` of the bridge to the output, unless its `seq` is not above the last one of its
 * ring: each new WebSocket brings the ring of the bridge again. The texts of one frame make one change of the output.
 */
export function appendStdio({ ring, seq, text: chunk }: { ring: number; seq: number; text: string }) {
  if (ring !== lastRing) {
    lastRing = ring;
    lastSeq = -1;
  }
  if (seq <= lastSeq) return;
  lastSeq = seq;
  pending.push(chunk);
  pendingLength += chunk.length;
  if (pendingLength > 2 * LIMIT) {
    const kept = pending.join("").slice(-LIMIT);
    pending = [kept];
    pendingLength = kept.length;
  }
  if (flushing) return;
  flushing = true;
  const flush = () => {
    flushing = false;
    const texts = pending.join("");
    pending = [];
    pendingLength = 0;
    appendOutput(texts);
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(flush);
  else setTimeout(flush, 16);
}
