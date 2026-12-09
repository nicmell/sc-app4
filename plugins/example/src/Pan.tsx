import { Knob } from "ui-components";

import { useControlBus } from "./control-bus.ts";
import styles from "./Control.module.css";
import { panText } from "./scale.ts";

import type { ReactElement } from "react";

/** A knob that follows and sets the control bus ~pan of the class Example, the position of its synth. */
export default function Pan(): ReactElement {
  const pan = useControlBus(
    "pan",
    "~pan places the synth of the example between the speakers",
  );
  return (
    <div className={styles["control"]}>
      <Knob
        label="Pan"
        min={-1}
        max={1}
        step={0.01}
        largeStep={0.1}
        anchor={0}
        value={pan.value ?? 0}
        disabled={!pan.enabled}
        valueLabel="always"
        formatValue={panText}
        onValueChange={(value) => {
          pan.set(value);
        }}
      />
      <p className={styles["note"]}>{pan.note}</p>
    </div>
  );
}
