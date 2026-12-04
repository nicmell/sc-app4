import { useEffect, useMemo, useState } from "react";
import { useSclang, useSclangReady } from "sclang-rpc/react";
import { freqAt, oncePerFrame, positionOf } from "./scale.ts";
import styles from "./Slider.module.css";

/** A slider that sets the control bus ~freq of main.scd, which drives the frequency of its synth. */
export default function Slider() {
  const sclang = useSclang();
  const ready = useSclangReady();
  /** The value of ~freq, or undefined while ~freq is not a bus yet. */
  const [freq, setFreq] = useState<number | undefined>();
  /** The error of the last set of ~freq. */
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    let subscription: string | undefined;
    const read = async () => {
      try {
        const ref = await sclang.request("perform", { target: { env: "freq" }, selector: "getSynchronous" });
        if (alive) setFreq(typeof ref.value === "number" ? ref.value : undefined);
      } catch {
        if (alive) setFreq(undefined);
      }
    };
    const offChanged = sclang.on("changed", (params) => {
      if (params.subscription === subscription) void read();
    });
    // subscribe refuses ~freq until main.scd creates it, after the boot of the server: try again until it exists.
    let retry: ReturnType<typeof setTimeout> | undefined;
    const subscribe = () =>
      sclang.request("subscribe", { target: { env: "freq" } }).then(
        (result) => {
          subscription = result.subscription;
          if (!alive) return void sclang.request("unsubscribe", { subscription }).catch(() => {});
          if (result.ref.class === "Bus") void read();
        },
        () => {
          if (alive) retry = setTimeout(subscribe, 500);
        },
      );
    void subscribe();
    return () => {
      alive = false;
      clearTimeout(retry);
      offChanged();
      if (subscription) sclang.request("unsubscribe", { subscription }).catch(() => {});
    };
  }, [sclang, ready]);

  const send = useMemo(
    () =>
      oncePerFrame<number>((value) => {
        sclang.request("perform", { target: { env: "freq" }, selector: "set", args: [{ float: value }] }).then(
          () => setError(undefined),
          (failure: Error) => setError(`cannot set ~freq: ${failure.message}`),
        );
      }, requestAnimationFrame),
    [sclang],
  );

  const enabled = ready && freq !== undefined;
  const note =
    error ??
    (!ready ? "waiting for sclang" : freq === undefined ? "waiting for ~freq: main.scd boots the server" : "~freq drives the synth of main.scd");
  return (
    <div className={styles.slider}>
      <label className={styles.row}>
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
        <output className={styles.value}>{freq === undefined ? "–" : `${Math.round(freq)} Hz`}</output>
      </label>
      <p className={styles.note}>{note}</p>
    </div>
  );
}
