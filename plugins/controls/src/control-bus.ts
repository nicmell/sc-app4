import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "sclang-rpc";
import { useSclang, useSclangReady } from "sclang-rpc/react";

import { oncePerFrame } from "./once-per-frame.ts";

import type { ObjectRef, SclangService } from "sclang-rpc";

/** Ends `subscription` in sclang, as best effort. */
async function unsubscribe(
  sclang: SclangService,
  subscription: string,
): Promise<void> {
  try {
    await sclang.request("unsubscribe", { subscription });
  } catch {
    // A sclang that is gone ended its subscriptions with it.
  }
}

/** A control bus ~name of sclang, as a widget follows and sets it. */
export interface ControlBus {
  /** The value of the bus, or undefined while ~name is not a control bus. */
  readonly value: number | undefined;
  /** Whether the control takes input: sclang answers, and ~name is a control bus. */
  readonly enabled: boolean;
  /** The note under the control: the error, else what ~name is. */
  readonly note: string;
  /** Shows `value` at once, and sets ~name to it at most once per frame. */
  readonly set: (value: number) => void;
}

/**
 * Follows the control bus ~`name`, as the controls of a JITGui follow their object, and sets it. `meaning` is the
 * note while ~`name` is a control bus.
 */
export function useControlBus(name: string, meaning: string): ControlBus {
  const sclang = useSclang();
  const ready = useSclangReady();
  const [value, setValue] = useState<number | undefined>();
  /** The error of the subscription, or of the last set of the bus. */
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!ready) {
      return;
    }
    let alive = true;
    let subscription: string | undefined;
    const show = (ref: ObjectRef) => {
      setValue(typeof ref.value === "number" ? ref.value : undefined);
    };
    const offChanged = sclang.on("changed", (params) => {
      if (params.subscription === subscription) {
        show(params.ref);
      }
    });
    const follow = async () => {
      try {
        const result = await sclang.request("subscribe", {
          target: { env: name },
          selector: "getSynchronous",
          dt: 0.1,
        });
        subscription = result.subscription;
        if (!alive) {
          await unsubscribe(sclang, result.subscription);
          return;
        }
        setError(undefined);
        show(result.ref);
      } catch (followError) {
        if (alive) {
          setError(`cannot follow ~${name}: ${errorMessage(followError)}`);
        }
      }
    };
    // follow shows its own failure.
    void follow();
    return () => {
      alive = false;
      offChanged();
      if (subscription !== undefined) {
        void unsubscribe(sclang, subscription);
      }
    };
  }, [sclang, ready, name]);

  const send = useMemo(() => {
    /** Sets the bus to `next`, and shows the error of the set, or none. */
    const write = async (next: number) => {
      try {
        await sclang.request("perform", {
          target: { env: name },
          selector: "set",
          args: [{ float: next }],
        });
        setError(undefined);
      } catch (writeError) {
        setError(`cannot set ~${name}: ${errorMessage(writeError)}`);
      }
    };
    return oncePerFrame<number>((next) => {
      // write shows its own failure.
      void write(next);
    }, requestAnimationFrame);
  }, [sclang, name]);

  let note = meaning;
  if (error !== undefined) {
    note = error;
  } else if (!ready) {
    note = "waiting for sclang";
  } else if (value === undefined) {
    note = `~${name} is not a control bus`;
  }
  return {
    value,
    enabled: ready && value !== undefined,
    note,
    set: (next) => {
      setValue(next);
      send(next);
    },
  };
}
