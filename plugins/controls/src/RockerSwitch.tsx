import { RockerSwitch as RockerSwitchControl } from "ui-components";

import styles from "./Control.module.css";
import { useVariable } from "./variable.ts";

import type { VariableProps } from "./variable.ts";
import type { ReactElement } from "react";

export type RockerSwitchProps = VariableProps;

/** A rocker switch bound to ~`variable`: on while its value is above 0. A flip writes 1 or 0. */
export default function RockerSwitch({
  variable = "",
  label = "",
}: RockerSwitchProps): ReactElement {
  const bound = useVariable(variable);
  return (
    <div className={styles["control"]}>
      <RockerSwitchControl
        label={label === "" ? variable : label}
        checked={(bound.value ?? 0) > 0}
        disabled={!bound.enabled}
        onCheckedChange={(on) => {
          bound.set(on ? 1 : 0);
        }}
      />
      {bound.note === "" ? null : (
        <p className={styles["note"]}>{bound.note}</p>
      )}
    </div>
  );
}
