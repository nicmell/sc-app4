import { ParameterField } from "ui-components";

import type { ReactElement } from "react";

export const title = "Parameter field";

export default function ParameterFieldDemo(): ReactElement {
  return (
    <>
      <ParameterField label="Index" min={0} defaultValue={4} size="sm" />
      <ParameterField
        label="Channels"
        min={1}
        max={128}
        defaultValue={2}
        size="sm"
      />
      <ParameterField
        label="Freq"
        unit="Hz"
        min={20}
        max={20_000}
        defaultValue={440}
      />
      <ParameterField label="Disabled" defaultValue={1} disabled />
    </>
  );
}
