import { Fader } from "ui-components";

import { useControlBus } from "./control-bus.ts";
import styles from "./Control.module.css";
import { freqAt, positionOf } from "./scale.ts";

import type { ReactElement } from "react";

/** A fader that follows and sets the control bus ~freq of the class ControlsSine, the frequency of its sine. */
export default function Freq(): ReactElement {
  const freq = useControlBus("freq", "~freq sets the frequency of the sine");
  return (
    <div className={styles["control"]}>
      <Fader
        label="Freq"
        className={styles["wide"]}
        orientation="horizontal"
        min={0}
        max={1}
        step={0.001}
        largeStep={0.1}
        value={positionOf(freq.value ?? 440)}
        disabled={!freq.enabled}
        valueLabel="always"
        formatValue={(position) =>
          freq.value === undefined ? "–" : `${Math.round(freqAt(position))} Hz`
        }
        onValueChange={(position) => {
          freq.set(freqAt(position));
        }}
      />
      <p className={styles["note"]}>{freq.note}</p>
    </div>
  );
}
