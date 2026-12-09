import { Fader } from "ui-components";

import type { ReactElement } from "react";

export const title = "Fader";

export default function FaderDemo(): ReactElement {
  return (
    <>
      <Fader label="Volume" defaultValue={-6} valueLabel="always" />
      <Fader
        label="Marks"
        defaultValue={0}
        marks={[6, 0, -6, -12, -24, -48, -60]}
      />
      <Fader label="sm" size="sm" defaultValue={-12} />
      <Fader label="lg" size="lg" defaultValue={-3} />
      <Fader label="Disabled" defaultValue={-20} disabled />
      <Fader
        label="Horizontal"
        className="wide"
        orientation="horizontal"
        min={0}
        max={100}
        defaultValue={40}
        valueLabel="always"
      />
    </>
  );
}
