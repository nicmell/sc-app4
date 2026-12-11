import { Input } from "ui-components";

import type { ReactElement } from "react";

export const title = "Input";

/** A text input, a number input and a disabled input. */
export default function InputDemo(): ReactElement {
  return (
    <div className="wide stack">
      <Input aria-label="Text" placeholder="Text" />
      <Input aria-label="Number" type="number" defaultValue={440} step="any" />
      <Input aria-label="Disabled" defaultValue="Disabled" disabled />
    </div>
  );
}
