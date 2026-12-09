export const MIN_FREQ = 20;
export const MAX_FREQ = 20000;

/** The frequency at `position`, from 0 to 1, on the exponential scale of \freq.asSpec. */
export function freqAt(position: number): number {
  return MIN_FREQ * (MAX_FREQ / MIN_FREQ) ** position;
}

/** The position of `freq` on the scale of freqAt. */
export function positionOf(freq: number): number {
  return Math.log(freq / MIN_FREQ) / Math.log(MAX_FREQ / MIN_FREQ);
}

/** A position of Pan2 as it reads: C in the middle, else the side and the percent, such as L 50 for -0.5. */
export function panText(pan: number): string {
  const percent = Math.round(Math.abs(pan) * 100);
  if (percent === 0) {
    return "C";
  }
  return `${pan < 0 ? "L" : "R"} ${percent}`;
}

/** A function that calls `send` with its last value, at most once per frame of `frame`. */
export function oncePerFrame<T>(
  send: (value: T) => void,
  frame: (callback: () => void) => unknown,
): (value: T) => void {
  let pending: { value: T } | undefined;
  return (value) => {
    if (pending !== undefined) {
      pending.value = value;
      return;
    }
    const next = { value };
    pending = next;
    frame(() => {
      pending = undefined;
      send(next.value);
    });
  };
}
