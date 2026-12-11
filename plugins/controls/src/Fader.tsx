import { Fader as FaderControl } from "ui-components";

import styles from "./Control.module.css";
import { map, specOf, unmap, valueText } from "./spec.ts";
import { useVariable } from "./variable.ts";

import type { SpecProps } from "./spec.ts";
import type { VariableProps } from "./variable.ts";
import type { ReactElement } from "react";

export interface FaderProps extends VariableProps, SpecProps {
  readonly orientation?: "horizontal" | "vertical";
}

/** A fader bound to ~`variable`, as a slider of an EnvirGui: it runs from 0 to 1, and its spec maps the position. */
export default function Fader({
  variable = "",
  label = "",
  units = "",
  orientation = "horizontal",
  ...spec
}: FaderProps): ReactElement {
  const bound = useVariable(variable);
  const range = specOf(spec);
  const readout =
    bound.value === undefined ? "–" : valueText(bound.value, units);
  return (
    <div className={styles["control"]}>
      <FaderControl
        label={label === "" ? variable : label}
        className={orientation === "horizontal" ? styles["wide"] : undefined}
        orientation={orientation}
        min={0}
        max={1}
        step={0.001}
        largeStep={0.1}
        value={bound.value === undefined ? 0 : unmap(range, bound.value)}
        disabled={!bound.enabled}
        valueLabel="always"
        formatValue={() => readout}
        onValueChange={(position) => {
          bound.set(map(range, position));
        }}
      />
      {bound.note === "" ? null : (
        <p className={styles["note"]}>{bound.note}</p>
      )}
    </div>
  );
}
