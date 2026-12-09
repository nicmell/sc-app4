import { RockerSwitch } from "ui-components";

import { useControlBus } from "./control-bus.ts";
import styles from "./Control.module.css";

import type { ReactElement } from "react";

/** A rocker switch that follows and sets the control bus ~gate of the class Example, the gate of its synth. */
export default function Gate(): ReactElement {
  const gate = useControlBus(
    "gate",
    "~gate opens and closes the synth of the example",
  );
  return (
    <div className={styles["control"]}>
      <RockerSwitch
        label="Gate"
        checked={(gate.value ?? 0) > 0}
        disabled={!gate.enabled}
        onCheckedChange={(on) => {
          gate.set(on ? 1 : 0);
        }}
      />
      <p className={styles["note"]}>{gate.note}</p>
    </div>
  );
}
