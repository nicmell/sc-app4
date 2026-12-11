import { Knob as KnobControl } from "ui-components";

import styles from "./Control.module.css";
import { useControlRange } from "./spec-lookup.ts";
import { map, unmap, valueText } from "./spec.ts";
import { useVariable } from "./variable.ts";

import type { SpecProps } from "./spec.ts";
import type { VariableProps } from "./variable.ts";
import type { ReactElement } from "react";

export interface KnobProps extends VariableProps, SpecProps {}

/** A knob bound to ~`variable`, as a slider of an EnvirGui: it turns from 0 to 1, and its spec maps the position. */
export default function Knob({
  variable = "",
  label = "",
  ...specProps
}: KnobProps): ReactElement {
  const bound = useVariable(variable);
  const { spec, units, note } = useControlRange(
    variable,
    bound.value,
    specProps,
  );
  const readout =
    bound.value === undefined ? "–" : valueText(bound.value, units);
  const shownNote = bound.note === "" ? note : bound.note;
  return (
    <div className={styles["control"]}>
      <KnobControl
        label={label === "" ? variable : label}
        min={0}
        max={1}
        step={0.001}
        largeStep={0.1}
        value={
          bound.value === undefined || spec === undefined
            ? 0
            : unmap(spec, bound.value)
        }
        disabled={!bound.enabled || spec === undefined}
        valueLabel="always"
        formatValue={() => readout}
        onValueChange={(position) => {
          if (spec !== undefined) {
            bound.set(map(spec, position));
          }
        }}
      />
      {shownNote === "" ? null : <p className={styles["note"]}>{shownNote}</p>}
    </div>
  );
}
