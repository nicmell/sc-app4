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

/** A function that calls `send` with its last value, at most once per frame of `frame`. */
export function oncePerFrame<T>(
  send: (value: T) => void,
  frame: (callback: () => void) => unknown,
): (value: T) => void {
  let pending: { value: T } | undefined;
  return (value) => {
    const scheduled = pending !== undefined;
    pending = { value };
    if (scheduled) {
      return;
    }
    frame(() => {
      const last = pending!.value;
      pending = undefined;
      send(last);
    });
  };
}
