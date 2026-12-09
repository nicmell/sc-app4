import { Knob } from "ui-components";

import type { ReactElement } from "react";

export const title = "Knob";

/** A pan as it reads: C in the middle, else the side and the percent. */
function panText(value: number): string {
  const percent = Math.round(Math.abs(value) * 100);
  if (percent === 0) {
    return "C";
  }
  return `${value < 0 ? "L" : "R"} ${percent}`;
}

/** A frequency as it reads, in Hz or kHz. */
function hzText(value: number): string {
  return value < 1000
    ? `${Math.round(value)} Hz`
    : `${(value / 1000).toFixed(1)} kHz`;
}

export default function KnobDemo(): ReactElement {
  return (
    <>
      <Knob label="xs" size="xs" defaultValue={30} />
      <Knob label="sm" size="sm" defaultValue={45} />
      <Knob label="Level" defaultValue={60} valueLabel="always" />
      <Knob label="lg" size="lg" defaultValue={75} />
      <Knob label="xl" size="xl" defaultValue={90} />
      <Knob
        label="Pan"
        min={-1}
        max={1}
        step={0.01}
        largeStep={0.1}
        anchor={0}
        defaultValue={0}
        formatValue={panText}
        valueLabel="always"
      />
      <Knob
        label="Cutoff"
        min={20}
        max={20_000}
        step={1}
        scale="log"
        defaultValue={1000}
        formatValue={hzText}
        valueLabel="always"
        marks={[20, 200, 2000, 20_000]}
      />
      <Knob label="Disabled" defaultValue={40} disabled />
    </>
  );
}
