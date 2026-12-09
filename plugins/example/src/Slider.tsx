import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "sclang-rpc";
import { useSclang, useSclangReady } from "sclang-rpc/react";

import { freqAt, oncePerFrame, positionOf } from "./scale.ts";
import styles from "./Slider.module.css";

import type { ReactElement } from "react";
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

/** The note under the slider: the error, else what ~freq is. */
function noteOf(
  error: string | undefined,
  ready: boolean,
  freq: number | undefined,
): string {
  if (error !== undefined) {
    return error;
  }
  if (!ready) {
    return "waiting for sclang";
  }
  return freq === undefined
    ? "~freq is not a control bus"
    : "~freq drives the synth of the example";
}

/** A slider that follows and sets the control bus ~freq of the class Example, which drives the frequency of its synth. */
export default function Slider(): ReactElement {
  const sclang = useSclang();
  const ready = useSclangReady();
  /** The value of the bus ~freq, or undefined while ~freq is not a control bus. */
  const [freq, setFreq] = useState<number | undefined>();
  /** The error of the subscription, or of the last set of ~freq. */
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!ready) {
      return;
    }
    let alive = true;
    let subscription: string | undefined;
    const show = (ref: ObjectRef) => {
      setFreq(typeof ref.value === "number" ? ref.value : undefined);
    };
    const offChanged = sclang.on("changed", (params) => {
      if (params.subscription === subscription) {
        show(params.ref);
      }
    });
    const follow = async () => {
      try {
        const result = await sclang.request("subscribe", {
          target: { env: "freq" },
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
          setError(`cannot follow ~freq: ${errorMessage(followError)}`);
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
  }, [sclang, ready]);

  const send = useMemo(() => {
    /** Sets ~freq to `value`, and shows the error of the set, or none. */
    const write = async (value: number) => {
      try {
        await sclang.request("perform", {
          target: { env: "freq" },
          selector: "set",
          args: [{ float: value }],
        });
        setError(undefined);
      } catch (writeError) {
        setError(`cannot set ~freq: ${errorMessage(writeError)}`);
      }
    };
    return oncePerFrame<number>((value) => {
      // write shows its own failure.
      void write(value);
    }, requestAnimationFrame);
  }, [sclang]);

  const enabled = ready && freq !== undefined;
  const note = noteOf(error, ready, freq);
  return (
    <div className={styles["slider"]}>
      <label className={styles["row"]}>
        <span>freq</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.001}
          value={positionOf(freq ?? 440)}
          disabled={!enabled}
          aria-label="freq"
          onChange={(event) => {
            const value = freqAt(Number(event.target.value));
            setFreq(value);
            send(value);
          }}
        />
        <output className={styles["value"]}>
          {freq === undefined ? "–" : `${Math.round(freq)} Hz`}
        </output>
      </label>
      <p className={styles["note"]}>{note}</p>
    </div>
  );
}
