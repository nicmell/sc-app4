import { useEffect, useMemo, useState } from "react";
import { useSclang, useSclangReady } from "sclang-rpc/react";

import { freqAt, oncePerFrame, positionOf } from "./scale.ts";
import styles from "./slider.module.css";

import type { ObjectRef } from "sclang-rpc";

/** A slider that follows and sets the control bus ~freq of the class Example, which drives the frequency of its synth. */
export default function Slider() {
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
    sclang
      .request("subscribe", {
        target: { env: "freq" },
        selector: "getSynchronous",
        dt: 0.1,
      })
      .then(
        (result) => {
          subscription = result.subscription;
          if (!alive) {
            return void sclang
              .request("unsubscribe", { subscription })
              .catch(() => {});
          }
          setError(undefined);
          show(result.ref);
        },
        (followError: Error) => {
          if (alive) {
            setError(`cannot follow ~freq: ${followError.message}`);
          }
        },
      );
    return () => {
      alive = false;
      offChanged();
      if (subscription) {
        sclang.request("unsubscribe", { subscription }).catch(() => {});
      }
    };
  }, [sclang, ready]);

  const send = useMemo(
    () =>
      oncePerFrame<number>((value) => {
        sclang
          .request("perform", {
            target: { env: "freq" },
            selector: "set",
            args: [{ float: value }],
          })
          .then(
            () => {
              setError(undefined);
            },
            (writeError: Error) => {
              setError(`cannot set ~freq: ${writeError.message}`);
            },
          );
      }, requestAnimationFrame),
    [sclang],
  );

  const enabled = ready && freq !== undefined;
  const note =
    error ??
    (ready
      ? freq === undefined
        ? "~freq is not a control bus"
        : "~freq drives the synth of the example"
      : "waiting for sclang");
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
