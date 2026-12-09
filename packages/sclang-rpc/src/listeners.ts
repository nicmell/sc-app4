/** The listeners of one event. */
export class Listeners<T> {
  private readonly listeners = new Set<(value: T) => void>();

  /** Adds `listener`, and returns the function that removes it. */
  add(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Calls the listeners of now with `value`. A listener added during the call waits for the next one, and a listener
   * removed during the call still gets this one.
   */
  emit(value: T): void {
    for (const listener of Array.from(this.listeners)) {
      listener(value);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
