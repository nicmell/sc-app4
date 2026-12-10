import { RockerSwitch } from "ui-components";

import type { ReactElement } from "react";

export const title = "Rocker switch";

export default function RockerSwitchDemo(): ReactElement {
  return (
    <>
      <RockerSwitch label="Power" defaultChecked />
      <RockerSwitch label="Gate" />
      <RockerSwitch
        label="Phase"
        orientation="horizontal"
        size="sm"
        onLabel="Ø"
        offLabel="Ø"
      />
      <RockerSwitch label="Disabled" disabled />
    </>
  );
}
