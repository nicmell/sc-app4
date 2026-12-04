import { useEffect, useMemo, useState } from "react";
import type { ParcelProps } from "sc-app-plugin";
import { freqAt, oncePerFrame, positionOf } from "./scale.ts";
import styles from "./Slider.module.css";

/** A slider that sets the control bus ~freq of main.scd, which drives the frequency of its synth. */
export default function Slider({ host }: ParcelProps) {
  const [ready, setReady] = useState(false);
  /** The value of ~freq, or undefined while ~freq is not a bus yet. */
  const [freq, setFreq] = useState<number | undefined>();

  useEffect(() => host.sclang.onReady(setReady), [host]);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    let subscription: string | undefined;
    const read = async () => {
      try {
        const ref = await host.sclang.request("perform", { target: { env: "freq" }, selector: "getSynchronous" });
        if (alive) setFreq(typeof ref.value === "number" ? ref.value : undefined);
      } catch {
        if (alive) setFreq(undefined);
      }
    };
    const offChanged = host.sclang.on("changed", (params) => {
      if (params.subscription === subscription) void read();
    });
    // subscribe refuses ~freq until main.scd creates it, after the boot of the server: try again until it exists.
    let retry: ReturnType<typeof setTimeout> | undefined;
    const subscribe = () =>
      host.sclang.request("subscribe", { target: { env: "freq" } }).then(
        (result) => {
          subscription = result.subscription;
          if (!alive) return void host.sclang.request("unsubscribe", { subscription }).catch(() => {});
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
      if (subscription) host.sclang.request("unsubscribe", { subscription }).catch(() => {});
    };
  }, [host, ready]);

  const send = useMemo(
    () =>
      oncePerFrame<number>((value) => {
        host.sclang
          .request("perform", { target: { env: "freq" }, selector: "set", args: [{ float: value }] })
          .catch((error: Error) => host.notify(`the example plugin cannot set ~freq: ${error.message}`, "error"));
      }, requestAnimationFrame),
    [host],
  );

  const enabled = ready && freq !== undefined;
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
      <p className={styles.note}>
        {!ready ? "waiting for sclang" : freq === undefined ? "waiting for ~freq: main.scd boots the server" : "~freq drives the synth of main.scd"}
      </p>
    </div>
  );
}
