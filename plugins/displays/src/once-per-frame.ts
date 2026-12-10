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
